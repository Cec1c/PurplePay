import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeFluidSettings,
  validateFluidSettingsPatch,
  fluidDefaults,
} from "../shared/fluidSettings.ts";
import { Store } from "../server/store.mjs";

test("legacy projects read with defaults without writing meta or changing revision", () => {
  const store = new Store(":memory:", "live");
  try {
    const before = store.getMeta("project");
    assert.equal(before.fluidEngine, undefined);
    assert.deepEqual(normalizeFluidSettings(store.summary().project), {
      fluidEngine: "endoh",
      fluidTimeScale: 100,
      fluidFineness: 1000,
      fluidViscosity: 0.35,
      fluidSpoutHeight: 115,
    });
    assert.deepEqual(store.getMeta("project"), before);
    const partial = {
      fluidEngine: "classic",
      fluidTimeScale: 14,
      fluidFineness: null,
      fluidViscosity: 1.234,
      fluidSpoutHeight: 47,
    };
    assert.deepEqual(normalizeFluidSettings(partial), {
      ...fluidDefaults,
      fluidEngine: "classic",
      fluidViscosity: 1.25,
      fluidSpoutHeight: 47,
    });
  } finally {
    store.close();
  }
});
test("fluid patch accepts only finite in-range primitives and quantizes viscosity", () => {
  const valid = {
    fluidEngine: ["endoh", "classic"],
    fluidTimeScale: [15, 36, 45, 100, 120, 150],
    fluidFineness: [500, 1000, 1400],
    fluidViscosity: [0.2, 2],
    fluidSpoutHeight: [30, 67, 150],
  };
  for (const [key, values] of Object.entries(valid)) {
    for (const v of values)
      assert.deepEqual(validateFluidSettingsPatch({ [key]: v, revision: 1 }), {
        [key]: v,
      });
    for (const v of [NaN, Infinity, null, false, [], {}, undefined])
      assert.throws(() => validateFluidSettingsPatch({ [key]: v }));
  }
  assert.deepEqual(validateFluidSettingsPatch({ fluidViscosity: 0.327 }), {
    fluidViscosity: 0.35,
  });
  assert.deepEqual(validateFluidSettingsPatch({ name: "demo" }), {});
});
test("saved time scales survive normalization within 15–150%", () => {
  for (const fluidTimeScale of [15, 45, 100, 150])
    assert.equal(
      normalizeFluidSettings({ fluidTimeScale }).fluidTimeScale,
      fluidTimeScale,
    );
  for (const fluidTimeScale of [14, 151]) {
    assert.throws(
      () => validateFluidSettingsPatch({ fluidTimeScale }),
      RangeError,
    );
    assert.equal(
      normalizeFluidSettings({ fluidTimeScale }).fluidTimeScale,
      100,
    );
  }
});
