package com.maricodes.flappyfy;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import android.widget.Toast;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Bundled game, served only to loopback so uploads and PKCE use a secure browser context. */
public final class MainActivity extends Activity {
    private static final int PORT = 5173;
    private static final String ORIGIN = "http://127.0.0.1:" + PORT;
    private WebView web;
    private ServerSocket server;
    private final ExecutorService requests = Executors.newFixedThreadPool(4);
    private ValueCallback<Uri[]> fileSelection;
    private volatile String spotifyState;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(Color.rgb(5, 5, 8));
        getWindow().setNavigationBarColor(Color.rgb(5, 5, 8));
        try {
            server = new ServerSocket();
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT));
        } catch (IOException error) {
            TextView message = new TextView(this);
            message.setText("Flappyfy could not start. Close other copies of the app, then reopen it.");
            message.setPadding(32, 80, 32, 32);
            setContentView(message);
            return;
        }
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(5, 5, 8));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri uri = request.getUrl();
                if ("http".equals(uri.getScheme()) && "127.0.0.1".equals(uri.getHost()) && uri.getPort() == PORT) return false;
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    if ("accounts.spotify.com".equals(uri.getHost()) && "/authorize".equals(uri.getPath()))
                        spotifyState = uri.getQueryParameter("state");
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException error) { Toast.makeText(MainActivity.this, "Install a browser to open this link.", Toast.LENGTH_LONG).show(); }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileSelection != null) fileSelection.onReceiveValue(null);
                fileSelection = callback;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                picker.addCategory(Intent.CATEGORY_OPENABLE);
                picker.setType("audio/*");
                try { startActivityForResult(picker, 100); }
                catch (ActivityNotFoundException error) {
                    fileSelection.onReceiveValue(null);
                    fileSelection = null;
                    Toast.makeText(MainActivity.this, "No file picker is available.", Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        web.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(web);
        web.requestApplyInsets();
        Thread acceptor = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket client = server.accept();
                    requests.execute(() -> serve(client));
                } catch (IOException ignored) { break; }
            }
        }, "Flappyfy assets");
        acceptor.setDaemon(true);
        acceptor.start();
        if (saved == null) web.loadUrl(ORIGIN + "/");
        else web.restoreState(saved);
    }

    private void serve(Socket socket) {
        try (Socket client = socket) {
            client.setSoTimeout(5000);
            BufferedReader input = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
            String line = input.readLine();
            if (line == null || line.length() > 16384) return;
            String[] request = line.split(" ");
            if (request.length < 2 || !("GET".equals(request[0]) || "HEAD".equals(request[0]))) return;
            String host = "";
            int headerBytes = 0;
            while ((line = input.readLine()) != null && !line.isEmpty()) {
                headerBytes += line.length();
                if (headerBytes > 32768) return;
                if (line.regionMatches(true, 0, "Host:", 0, 5)) host = line.substring(5).trim();
            }
            // Reject cross-origin DNS rebinding and absolute-form requests.
            if (!host.equals("127.0.0.1:" + PORT) || !request[1].startsWith("/") || request[1].startsWith("//")) return;
            Uri uri = Uri.parse(ORIGIN + request[1]);
            boolean callback = "/".equals(uri.getPath()) && uri.getQueryParameter("state") != null
                && (uri.getQueryParameter("code") != null || uri.getQueryParameter("error") != null);
            byte[] body;
            String type;
            int status = 200;
            if (callback && spotifyState != null && spotifyState.equals(uri.getQueryParameter("state"))) {
                spotifyState = null;
                String callbackUrl = ORIGIN + request[1];
                runOnUiThread(() -> { if (web != null) web.loadUrl(callbackUrl); });
                type = "text/html; charset=utf-8";
                body = ("<!doctype html><meta name='viewport' content='width=device-width'><title>Flappyfy</title>"
                    + "<body style='background:#050508;color:white;font:20px sans-serif;padding:32px'>"
                    + "<h1>Return to Flappyfy</h1><p>Continue in the app to finish connecting Spotify.</p>"
                    + "<a style='color:#00f0ff' href='flappyfy://return'>Open Flappyfy</a></body>").getBytes(StandardCharsets.UTF_8);
            } else {
                String path = uri.getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                if (path.contains("..") || path.contains("\\")) return;
                type = mime(path);
                try (InputStream asset = getAssets().open("web" + path)) {
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    byte[] buffer = new byte[16384];
                    int count;
                    while ((count = asset.read(buffer)) != -1) bytes.write(buffer, 0, count);
                    body = bytes.toByteArray();
                } catch (IOException error) {
                    status = 404;
                    body = "Not found".getBytes(StandardCharsets.UTF_8);
                    type = "text/plain";
                }
            }
            OutputStream output = client.getOutputStream();
            String headers = "HTTP/1.1 " + status + (status == 200 ? " OK" : " Not Found") + "\r\nContent-Type: " + type
                + "\r\nContent-Length: " + body.length + "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            output.write(headers.getBytes(StandardCharsets.US_ASCII));
            if (!"HEAD".equals(request[0])) output.write(body);
            output.flush();
        } catch (IOException | RuntimeException ignored) {}
    }

    private static String mime(String path) {
        if (path.endsWith(".html")) return "text/html; charset=utf-8";
        if (path.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (path.endsWith(".css")) return "text/css; charset=utf-8";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".webmanifest")) return "application/manifest+json";
        return "application/octet-stream";
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 100 && fileSelection != null) {
            fileSelection.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[]{data.getData()} : null);
            fileSelection = null;
        }
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (web != null) web.saveState(state);
    }
    @Override protected void onPause() { super.onPause(); if (web != null) web.onPause(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        // Let Flappyfy close its current screen. From Home, keep the WebView
        // and its Spotify session alive while returning to the Android launcher.
        web.evaluateJavascript(
            "window.dispatchEvent(new Event('flappyfy:back', { cancelable: true }))",
            result -> {
                if ("true".equals(result)) moveTaskToBack(true);
            }
        );
    }
    @Override protected void onDestroy() {
        if (server != null) try { server.close(); } catch (IOException ignored) {}
        requests.shutdownNow();
        if (fileSelection != null) fileSelection.onReceiveValue(null);
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
