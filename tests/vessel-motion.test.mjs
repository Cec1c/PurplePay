import test from "node:test";
import assert from "node:assert/strict";
import Matter from "matter-js";
import { VesselMotion } from "../shared/vesselMotion.ts";
import { FluidSurface } from "../shared/fluid.ts";
import { vessels } from "../shared/vessels.ts";
import {
  createCrystalWorld,
  makeCrystal,
  immerseCrystal,
  driveCrystalWorld,
} from "../shared/crystals.ts";

test("dragging generates bounded inertia and springs back at different refresh rates", () => {
  const poses = [];
  for (const hz of [30, 60, 120]) {
    const motion = new VesselMotion();
    motion.drag(180, -60);
    motion.step(1 / hz);
    assert.ok(
      motion.gravityX < 0,
      "rightward acceleration should throw contents left",
    );
    for (let i = 0; i < hz; i++) motion.step(1 / hz);
    assert.ok(
      motion.x > 40 && motion.x < 68 && motion.angle > 6 && motion.angle <= 12,
    );
    poses.push(motion.x);
    motion.release();
    for (let i = 0; i < hz * 5; i++) motion.step(1 / hz);
    assert.ok(!motion.moving);
    assert.equal(motion.x, 0);
    assert.equal(motion.angle, 0);
  }
  assert.ok(
    Math.max(...poses) - Math.min(...poses) < 0.05,
    "refresh rate changed the motion",
  );
});

test("reduced motion tracks direct manipulation without tilt, inertia or rebound", () => {
  const motion = new VesselMotion();
  motion.drag(100, -50);
  motion.step(1 / 60, true);
  assert.ok(motion.x > 0);
  assert.equal(motion.angle, 0);
  assert.equal(motion.gravityX, 0);
  motion.release();
  motion.step(1 / 60, true);
  assert.equal(motion.x, 0);
  assert.equal(motion.y, 0);
});

test("already sleeping crystals visibly slide and tumble when the vessel is shaken again", (t) => {
  const receipts = [
    ["receipt-demo-1", 320000],
    ["receipt-demo-2", 124000],
    ["1d964bf7-749b-4c86-8715-d06a75740b2e", 12000],
    ["0443da48-bec3-4e92-b098-77a5c55728c7", 300],
  ];
  for (const vessel of vessels)
    for (const hz of [30, 60, 120]) {
      const engine = createCrystalWorld(vessel),
        motion = new VesselMotion(),
        fluid = new FluidSurface();
      fluid.left = vessel.left;
      fluid.right = vessel.right;
      fluid.level = vessel.bottom - (vessel.bottom - vessel.top) * 0.76;
      const bodies = receipts.map(([id, amount], i) =>
        makeCrystal(id, amount, vessel, i),
      );
      Matter.Composite.add(engine.world, bodies);
      const step = () => {
        driveCrystalWorld(engine, motion);
        for (const body of bodies) immerseCrystal(body, fluid, engine.gravity);
        Matter.Engine.update(engine, 1000 / 60);
      };
      for (let i = 0; i < 900; i++) step();
      assert.ok(
        bodies.every((body) => body.isSleeping),
        "must start from a settled, sleeping bed",
      );
      const before = bodies.map((body) => ({
        ...body.position,
        angle: body.angle,
      }));
      const travel = bodies.map(() => 0),
        rotation = bodies.map(() => 0);
      let accumulator = 0;
      for (let frame = 0; frame < hz * 4; frame++) {
        motion.drag(Math.sin((frame / hz) * Math.PI * 3) * 130, 0);
        motion.step(1 / hz);
        fluid.tilt(-motion.gravityX / motion.gravityY, 1 / hz);
        fluid.step(1 / hz);
        accumulator += 1 / hz;
        while (accumulator >= 1 / 60 - 1e-9) {
          step();
          accumulator -= 1 / 60;
          bodies.forEach((body, i) => {
            travel[i] = Math.max(
              travel[i],
              Math.hypot(
                body.position.x - before[i].x,
                body.position.y - before[i].y,
              ),
            );
            rotation[i] = Math.max(
              rotation[i],
              Math.abs(body.angle - before[i].angle),
            );
            // The bottle's shoulders make the chamber concave; Matter's
            // Vertices.contains only accepts convex polygons.
            let inside = false;
            const { x, y } = body.position;
            vessel.chamber.forEach(([ax, ay], j) => {
              const [bx, by] = vessel.chamber[(j + 1) % vessel.chamber.length];
              if (
                ay > y !== by > y &&
                x < ((bx - ax) * (y - ay)) / (by - ay) + ax
              )
                inside = !inside;
            });
            assert.ok(
              inside,
              `${vessel.id}: escaped while moving at ${x}, ${y}`,
            );
          });
        }
      }
      t.diagnostic(
        `${vessel.id} ${hz}Hz: local travel ${travel.map((value) => value.toFixed(1)).join(", ")} SVG units`,
      );
      assert.ok(
        travel.every((value) => value > 12),
        `${vessel.id} ${hz}Hz: a settled crystal remained stuck`,
      );
      assert.ok(
        travel[0] > 20,
        "largest crystal needs visible travel independent of the SVG parent transform",
      );
      assert.ok(
        rotation.some((value) => value > 0.15),
        "irregular crystals should rotate as they collide and slide",
      );
      motion.release();
      for (let i = 0; i < 900; i++) {
        motion.step(1 / 60);
        fluid.tilt(-motion.gravityX / motion.gravityY, 1 / 60);
        fluid.step(1 / 60);
        step();
      }
      assert.ok(
        bodies.every((body) => body.speed < 0.1 && body.isSleeping),
        "must settle and sleep again after release",
      );
      Matter.Engine.clear(engine);
    }
});

test("repeated shaking keeps immersed crystals inside every container and does not change mean water level", () => {
  for (const vessel of vessels) {
    const motion = new VesselMotion(),
      fluid = new FluidSurface(),
      engine = createCrystalWorld(vessel);
    fluid.left = vessel.left;
    fluid.right = vessel.right;
    fluid.level = vessel.top + 70;
    const bodies = Array.from({ length: 8 }, (_, i) =>
      makeCrystal(`drag-${i}`, 20000 * (i + 1), vessel, i),
    );
    Matter.Composite.add(engine.world, bodies);
    for (let frame = 0; frame < 1800; frame++) {
      if (frame < 300)
        motion.drag(Math.sin(frame / 7) * 200, Math.cos(frame / 12) * 60);
      else motion.release();
      motion.step(1 / 60);
      fluid.tilt(-motion.gravityX / motion.gravityY, 1 / 60);
      fluid.step(1 / 60);
      driveCrystalWorld(engine, motion);
      for (const body of bodies) {
        immerseCrystal(body, fluid, engine.gravity);
      }
      Matter.Engine.update(engine, 1000 / 60);
    }
    assert.ok(
      Math.abs(fluid.height((fluid.left + fluid.right) / 2) - fluid.level) <
        0.01,
    );
    for (const body of bodies) {
      assert.ok(
        body.position.x > vessel.left && body.position.x < vessel.right,
        `${vessel.id}: horizontal escape`,
      );
      assert.ok(
        body.position.y > vessel.bottom - 140 &&
          body.position.y < vessel.bottom,
        `${vessel.id}: vertical escape`,
      );
      assert.ok(body.speed < 0.1);
    }
    Matter.Engine.clear(engine);
  }
});
