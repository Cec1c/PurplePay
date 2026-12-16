import test from "node:test";
import assert from "node:assert/strict";
import { SandCluster, insideChamber, createSandBed } from "../shared/sand.ts";
import { VesselMotion } from "../shared/vesselMotion.ts";
import { createCrystalWorld, makeCrystal } from "../shared/crystals.ts";
import { vessels } from "../shared/vessels.ts";
import Matter from "matter-js";

test("sand disperses under vessel motion, remains contained and reunites with its receipt", () => {
  for (const vessel of vessels) {
    const engine = createCrystalWorld(vessel);
    const body = makeCrystal("receipt-sand", 320000, vessel, 0);
    Matter.Composite.add(engine.world, body);
    for (let i = 0; i < 720; i++) Matter.Engine.update(engine, 1000 / 60);
    const anchor = { ...body.position, angle: body.angle };
    const cluster = new SandCluster(body.label, 320000);
    const motion = new VesselMotion();
    const bed = createSandBed(vessel);
    assert.ok(bed.grains.length > 100, vessel.id);
    bed.step({ x: 0, y: 0, angle: 0 }, motion, vessel.chamber);
    assert.ok(
      bed.grains.every((grain) => insideChamber(grain, vessel.chamber)),
      `${vessel.id} sand bed`,
    );
    cluster.step(anchor, motion, vessel.chamber);
    const original = cluster.grains.map((grain) => ({
      x: grain.x,
      y: grain.y,
    }));
    motion.vx = 220;
    motion.angularVelocity = 60;
    motion.accelerationX = 800;
    for (let i = 0; i < 30; i++) cluster.step(anchor, motion, vessel.chamber);
    assert.ok(
      cluster.grains.some(
        (grain, i) =>
          Math.hypot(grain.x - original[i].x, grain.y - original[i].y) > 15,
      ),
      vessel.id,
    );
    assert.ok(
      cluster.grains.every((grain) => insideChamber(grain, vessel.chamber)),
      `${vessel.id} escape`,
    );
    motion.vx = motion.angularVelocity = motion.accelerationX = 0;
    for (let i = 0; i < 1500; i++) cluster.step(anchor, motion, vessel.chamber);
    const maxError = Math.max(
      ...cluster.grains.map((grain, i) =>
        Math.hypot(grain.x - original[i].x, grain.y - original[i].y),
      ),
    );
    assert.ok(maxError < 0.6, `${vessel.id} reunion ${maxError}`);
    assert.equal(cluster.id, "receipt-sand");
    cluster.step(anchor, motion, vessel.chamber, true);
    assert.equal(cluster.dispersion, 0);
    assert.equal(cluster.active, false);
    Matter.Engine.clear(engine);
  }
});
