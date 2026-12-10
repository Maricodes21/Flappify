import test from "node:test";
import assert from "node:assert/strict";
import { resolveSpotifyRedirectUri } from "../src/services/spotifyAuth.js";

test("an unconfigured callback uses the current entry path without OAuth parameters", () => {
  assert.equal(resolveSpotifyRedirectUri({
    href: "https://example.com/flappy/?code=one-time&state=state#home",
  }), "https://example.com/flappy/");
});

test("IPv6 loopback supports local HTTP callbacks", () => {
  assert.equal(resolveSpotifyRedirectUri({
    href: "http://[::1]:4173/index.html?code=one-time",
  }), "http://[::1]:4173/index.html");
});

test("an explicit runtime loopback callback cannot discard the hosted login session", () => {
  assert.throws(() => resolveSpotifyRedirectUri({
    href: "https://example.com/flappy/",
    runtimeUri: "http://127.0.0.1:4173/",
  }), /different address/);
});

test("hosted mobile builds discard the desktop loopback default and retain their entry path", () => {
  assert.equal(resolveSpotifyRedirectUri({
    href: "https://example.com/flappy/index.html?code=one-time&state=state#home",
    configuredUri: "http://127.0.0.1:5173/",
  }), "https://example.com/flappy/index.html");
});

test("an explicit callback keeps its exact spelling and path", () => {
  assert.equal(resolveSpotifyRedirectUri({
    href: "https://example.com/flappy/",
    configuredUri: "https://example.com/flappy/callback",
  }), "https://example.com/flappy/callback");
});

test("runtime mobile configuration takes precedence over the build default", () => {
  assert.equal(resolveSpotifyRedirectUri({
    href: "https://example.com/flappy/",
    configuredUri: "http://127.0.0.1:5173/",
    runtimeUri: " https://example.com/flappy/ ",
  }), "https://example.com/flappy/");
});

test("a preview port cannot silently replace the registered development callback", () => {
  assert.throws(() => resolveSpotifyRedirectUri({
    href: "http://127.0.0.1:4173/",
    configuredUri: "http://127.0.0.1:5173/",
  }), /Open Flappyfy at http:\/\/127\.0\.0\.1:5173\//);
});

test("local preview works when its own callback is configured", () => {
  assert.equal(resolveSpotifyRedirectUri({
    href: "http://127.0.0.1:4173/",
    configuredUri: "http://127.0.0.1:4173/",
  }), "http://127.0.0.1:4173/");
});

test("unsafe, malformed, and cross-origin callbacks fail before leaving the app", () => {
  for (const configuredUri of ["invalid", "http://localhost:5173/", "http://192.168.1.5/", "file:///game.html", "https://other.example/", "https://example.com/?code=old", "https://example.com/#home", "https://user:password@example.com/"]) {
    assert.throws(() => resolveSpotifyRedirectUri({ href: "https://example.com/", configuredUri }));
  }
});
