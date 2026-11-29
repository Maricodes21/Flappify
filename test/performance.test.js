import test from "node:test";
import assert from "node:assert/strict";
import { initialRenderQuality, renderPixelRatio, nextRenderQuality } from "../src/game/performance.js";

test("Automatic quality starts balanced on phones, full on desktop", () => {
  assert.equal(initialRenderQuality("auto", true), "balanced");
  assert.equal(initialRenderQuality("auto", false), "high");
  assert.equal(initialRenderQuality("performance", false), "low");
  assert.equal(initialRenderQuality("quality", true), "high");
});

test("Resolution has quality-dependent limits", () => {
  assert.equal(renderPixelRatio(3, "high"), 2);
  assert.equal(renderPixelRatio(3, "balanced"), 1.5);
  assert.equal(renderPixelRatio(3, "low"), 1.15);
  assert.equal(renderPixelRatio(1, "low"), 1);
});

test("Adaptive quality lowers only after sustained slow frames", () => {
  assert.equal(nextRenderQuality("balanced", 30, 15, 30), "balanced");
  assert.equal(nextRenderQuality("balanced", 16.6, 8, 120), "balanced");
  assert.equal(nextRenderQuality("high", 23, 9, 120), "balanced");
  assert.equal(nextRenderQuality("balanced", 16, 13, 120), "low");
});
