import test from "node:test";
import assert from "node:assert/strict";
import Matter from "matter-js";
import { FluidSurface } from "../shared/fluid.ts";
import {
  crystalVertices,
  createCrystalWorld,
  makeCrystal,
  immerseCrystal,
  CRYSTALS_PER_LAYER,
} from "../shared/crystals.ts";
import { vessels } from "../shared/vessels.ts";

test("localized water impact propagates, conserves mean level, and damps to rest", () => {
  const water = new FluidSurface();
  water.disturb(200, 175, 16);
  for (let i = 0; i < 45; i++) water.step(1 / 60);
  assert.ok(
    Math.abs(water.height(300) - water.level) > 0.02,
    "wave did not propagate",
  );
  assert.ok(water.activity > 0.1);
  assert.ok(
    Math.abs(water.heights.reduce((a, b) => a + b, 0)) < 0.001,
    "impact changed ledger water volume",
  );
  for (let i = 0; i < 1000; i++) water.step(1 / 60);
  assert.ok(water.activity < 0.01, `undamped activity ${water.activity}`);
  for (let i = 0; i < 1000; i++) {
    water.disturb(250, 180);
    water.step(0.05);
  }
  assert.ok([...water.heights, ...water.velocities].every(Number.isFinite));
  water.enabled = false;
  water.step(1 / 60);
  assert.equal(water.activity, 0);
});

test("regular cube projections scale by amount and immersed bodies sink and settle in every vessel", () => {
  assert.deepEqual(crystalVertices("a", 320000), crystalVertices("a", 320000));
  assert.deepEqual(crystalVertices("a", 320000), crystalVertices("b", 320000));
  assert.equal(crystalVertices("a", 320000).length, 6);
  assert.ok(
    Math.abs(crystalVertices("a", 320000)[0].y) >
      Math.abs(crystalVertices("a", 10000)[0].y),
  );
  for (const vessel of vessels) {
    const engine = createCrystalWorld(vessel),
      fluid = new FluidSurface();
    fluid.level = vessel.top + 40;
    const bodies = Array.from({ length: CRYSTALS_PER_LAYER }, (_, i) =>
      makeCrystal(`submerged-${i}`, 10000 * (i + 1), vessel, i),
    );
    Matter.Composite.add(engine.world, bodies);
    for (let i = 0; i < 1800; i++) {
      for (const body of bodies) immerseCrystal(body, fluid);
      Matter.Engine.update(engine, 1000 / 60);
    }
    for (const body of bodies) {
      assert.ok(
        body.position.y > vessel.bottom - 140 &&
          body.position.y < vessel.bottom,
        `${vessel.id}: did not sink`,
      );
      assert.ok(
        body.position.x > vessel.left && body.position.x < vessel.right,
      );
      assert.ok(body.speed < 0.1, `${vessel.id}: did not settle`);
    }
    Matter.Engine.clear(engine);
  }
});
