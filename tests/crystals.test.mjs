import test from "node:test";
import assert from "node:assert/strict";
import Matter from "matter-js";
import { vessels } from "../shared/vessels.ts";
import {
  createCrystalWorld,
  makeCrystal,
  shakeCrystals,
  crystalRadius,
  CRYSTALS_PER_LAYER,
} from "../shared/crystals.ts";

test("receipt crystals grow with amount and settle inside every vessel after collisions and shaking", () => {
  assert.ok(crystalRadius(10000) < crystalRadius(320000));
  for (const vessel of vessels) {
    const engine = createCrystalWorld(vessel);
    const bodies = Array.from({ length: CRYSTALS_PER_LAYER }, (_, i) =>
      makeCrystal(`receipt-${i}`, [10000, 124000, 320000][i % 3], vessel, i),
    );
    Matter.Composite.add(engine.world, bodies);
    for (let i = 0; i < 900; i++) Matter.Engine.update(engine, 1000 / 60);
    for (const body of bodies) {
      assert.ok(
        Number.isFinite(body.position.x) && Number.isFinite(body.position.y),
      );
      assert.ok(
        body.position.y < vessel.bottom && body.position.y > vessel.top,
        `${vessel.id}: body escaped vertically: ${body.position.y}`,
      );
      assert.ok(
        body.position.x > vessel.left && body.position.x < vessel.right,
        `${vessel.id}: body escaped horizontally: ${body.position.x}`,
      );
    }
    const before = bodies.map((b) => ({ ...b.position }));
    shakeCrystals(engine);
    Matter.Engine.update(engine, 1000 / 60);
    assert.ok(bodies.some((b, i) => b.position.y < before[i].y));
    for (let i = 0; i < 900; i++) Matter.Engine.update(engine, 1000 / 60);
    assert.ok(
      bodies.every(
        (b) => Math.abs(b.velocity.x) < 0.2 && Math.abs(b.velocity.y) < 0.2,
      ),
      `${vessel.id}: crystals did not settle`,
    );
    Matter.Composite.clear(engine.world, false);
    Matter.Engine.clear(engine);
  }
});
