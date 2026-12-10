const isLoopback = hostname => hostname === "127.0.0.1" || hostname === "[::1]";

// Keep the exact callback path, including index.html and trailing slashes.
// OAuth state is stored on this origin, so another origin cannot finish login.
export function resolveSpotifyRedirectUri({ href, configuredUri, runtimeUri }) {
  const current = new URL(href);
  current.search = "";
  current.hash = "";
  const configured = runtimeUri?.trim() || configuredUri?.trim();
  let redirect = current;
  if (configured) {
    try { redirect = new URL(configured); }
    catch { throw new Error("The Spotify redirect URL is invalid. Check the app's Spotify configuration."); }
    // A desktop development default must never send a hosted mobile PWA to localhost.
    if (!runtimeUri?.trim() && isLoopback(redirect.hostname) && !isLoopback(current.hostname)) {
      redirect = current;
    }
  }
  if (redirect.protocol !== "https:" && !(redirect.protocol === "http:" && isLoopback(redirect.hostname))) {
    throw new Error("Spotify login needs an HTTPS app address (or http://127.0.0.1 for local testing). Open the hosted app instead of a downloaded file or an HTTP network address.");
  }
  if (redirect.search || redirect.hash || redirect.username || redirect.password) {
    throw new Error("The Spotify redirect URL must not contain query parameters, a fragment, or credentials.");
  }
  if (redirect.origin !== current.origin) {
    throw new Error(`Open Flappyfy at ${redirect.href} to connect Spotify. This copy uses a different address, so it cannot recover the login session there.`);
  }
  // Do not normalize the configured string: Spotify compares it with its allowlist.
  return redirect === current ? current.href : configured;
}
