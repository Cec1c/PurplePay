import test from "node:test";
import { createShake } from "../src/demo/shake.ts";
import assert from "node:assert/strict";
import {
  createEndohFluid,
  calibrateVessel,
  chamberSpanAtY,
} from "../shared/endohFluid.ts";
import { VesselMotion } from "../shared/vesselMotion.ts";
import { personalVessels, chooseVessel } from "../src/vessels.ts";
const vessels = personalVessels.map((v) => chooseVessel(500000, 710000, v.id));
const cap = {
  cup: 940,
  bowl: 1010,
  birdbath: 530,
  cola: 920,
  coffee: 785,
  flask: 956,
  carafe: 1003,
  tumbler: 994,
  jar: 1358,
};
const dt = 1 / 60;
function check(f) {
  const shape = f.vessel;
  for (let i = f.wallCount; i < f.totalCount; i++) {
    if (!Number.isFinite(f.px[i] + f.py[i] + f.vx[i] + f.vy[i]))
      assert.fail("non-finite particle");
    if (f.pState[i] || f.pAirborneStream[i]) continue;
    const x = f.px[i],
      y = f.py[i];
    if (shape.openTop && y < shape.chamber[0][1]) continue;
    const [l, r] = chamberSpanAtY(shape, y);
    if (
      y > shape.bottom ||
      x < l - 0.001 ||
      x > r + 0.001 ||
      y < shape.chamber[0][1]
    )
      assert.fail(shape.id + " tunneled at " + [x, y, l, r]);
  }
}
test("capacity follows chamber area and mouth width for additional vessels", () => {
  const box = calibrateVessel({
    id: "box",
    chamber: [
      [0, 0],
      [90, 0],
      [90, 120],
      [0, 120],
    ],
  });
  assert.equal(box.fullParticles, 180);
  assert.equal(box.openTop, true);
  assert.equal(
    calibrateVessel({
      ...box,
      id: "jar",
      chamber: [
        [0, 0],
        [89, 0],
        [89, 120],
        [0, 120],
      ],
    }).openTop,
    false,
  );
});
for (const fluidTimeScale of [100, 150])
  for (const vessel of vessels)
    for (const fluidFineness of [500, 1000, 1400]) {
      test(`${vessel.styleId} ${fluidFineness} at ${fluidTimeScale}% caps at 142%, stays inside and sleeps after a whip`, () => {
        const f = createEndohFluid(vessel, 1.42, {
          fluidFineness,
          fluidTimeScale,
        });
        assert.equal(
          f.vessel.openTop,
          !["cola", "flask"].includes(vessel.styleId),
        );
        const n = Math.round((cap[vessel.styleId] * fluidFineness) / 1000);
        assert.equal(f.count, n);
        check(f);
        const vertical = f.vy.slice();
        // A leftward drag gives the liquid a rightward impulse, reinforcing the whip.
        f.applyDragImpulse(-80);
        f.applySloshWhip(1);
        assert.deepEqual(f.vy, vertical);
        for (let i = 0; i < 2100 && !f.sleeping; i++) {
          f.step(dt);
          assert.equal(f.count, n);
          assert.equal(f.dissolved - f.returned, f.pending);
          check(f);
        }
        assert.ok(
          f.sleeping,
          JSON.stringify([
            f.avgSpeed,
            f.peakSpeed,
            f.tilt,
            f.spilled,
            f.airborne,
            f.pending,
          ]),
        );
        assert.equal(f.dissolved, f.returned);
        assert.equal(f.pending + f.airborne + f.spilled, 0);
        if (f.vessel.openTop) assert.ok(f.dissolved > 0);
        const steps = f.simSteps;
        f.step(dt);
        assert.equal(f.simSteps, steps);
      });
    }
test("default flow runs at 100% and switches to four substeps above 100%", () => {
  const f = createEndohFluid(vessels[0], 0.1);
  const normal = createEndohFluid(vessels[0], 0.1, { fluidTimeScale: 100 });
  f.step(dt);
  normal.step(dt);
  assert.deepEqual(f.py, normal.py);
  const before = f.simSteps;
  f.configure({ fluidTimeScale: 150 });
  f.step(dt);
  assert.equal(f.simSteps - before, 4);
});
test("world stream ignores ±55px and ±9°; a missed neck returns by the spout", () => {
  const f = createEndohFluid(
    vessels.find((v) => v.styleId === "cola"),
    0,
    { fluidTimeScale: 100, fluidSpoutHeight: 150 },
  );
  f.setRatio(0.02);
  let sky = 0,
    inside = 0,
    spill = 0,
    mist = 0;
  for (let i = 0; i < 620; i++) {
    const dir = i < 70 ? 1 : i < 140 ? -1 : 0;
    f.applyDragImpulse(dir * 40);
    f.step(dt, {
      x: dir * 55,
      angle: dir * 9,
      y: 0,
      moving: !!dir,
      gravityX: dir * 0.6,
      gravityY: 0.7,
    });
    for (let j = f.wallCount; j < f.totalCount; j++) {
      if (f.pAirborneStream[j] || f.pState[j] === 1) {
        assert.ok(Math.abs(f.px[j] - 250) <= 6);
        assert.equal(f.vx[j], 0);
      }
      sky += Number(f.pAirborneStream[j] === 1);
      inside += Number(f.pAirborneStream[j] === 2);
    }
    spill += f.spilled;
    mist += Number(f.mistPool.some((p) => p.active));
  }
  assert.ok(sky && inside && spill && mist);
  assert.equal(f.count, f.target);
  assert.equal(f.airborne + f.pending + f.spilled, 0);
  assert.ok(f.returned > 0);
  assert.equal(f.dissolved, f.returned);
  f.setRatio(0);
  for (let i = 0; i < 100; i++) f.step(dt);
  assert.equal(f.count, 0);
});
test("motion has bounded vertical gravity, real-time sleep and independent simulations", () => {
  const m = new VesselMotion();
  for (let i = 0; i < 120; i++) {
    m.drag(500 * Math.sin(i), i % 2 ? 500 : -500);
    m.step(dt);
    assert.ok(m.gravityY / 0.7 >= 0.72 && m.gravityY <= 0.945);
  }
  for (const fluidTimeScale of [15, 45, 100, 150]) {
    const f = createEndohFluid(vessels[0], 0, { fluidTimeScale });
    for (let i = 0; i < 179; i++) f.step(dt);
    assert.equal(f.sleeping, false);
    f.step(dt);
    assert.equal(f.sleeping, true);
    f.configure({ fluidViscosity: 2 });
    assert.equal(f.viscosity, 2);
    assert.equal(f.sleeping, false);
  }
});

test("crystal ripples are local and payment impacts never double the SSE volume", () => {
  const f = createEndohFluid(
    vessels.find((v) => v.styleId === "cup"),
    0.45,
  );
  const volume = f.count;
  const vertical = f.vy.slice();
  const lateral = f.vx.slice();
  f.ripple(250, 4);
  assert.deepEqual(f.vy, vertical);
  let moved = 0;
  for (let i = f.wallCount; i < f.totalCount; i++) {
    const delta = f.vx[i] - lateral[i];
    if (delta === 0) continue;
    assert.ok(Math.abs(f.px[i] - 250) < 32);
    assert.ok(delta * (f.px[i] - 250) > 0);
    moved++;
  }
  assert.ok(moved > 0);
  f.impact(0.05);
  assert.ok(f.pending > 0);
  assert.equal(f.count, volume);
  f.setRatio(0.5);
  let stream = false;
  for (let i = 0; i < 500; i++) {
    f.step(dt);
    stream ||= f.airborne > 0;
    assert.ok(f.count <= f.target);
  }
  assert.ok(stream);
  assert.equal(f.count, cap.cup / 2);
  assert.equal(f.airborne + f.spilled + f.pending, 0);
  f.setRatio(0.55);
  f.impact(0.05);
  assert.equal(f.pending, 0);
  for (let i = 0; i < 500; i++) f.step(dt);
  assert.equal(f.count, Math.round(cap.cup * 0.55));
  check(f);
});

test("the vertical stream is independent of drag and rotation for every personal style", () => {
  for (const vessel of vessels) {
    const f = createEndohFluid(vessel, 0, { fluidTimeScale: 100 });
    f.setRatio(0.015);
    let sky = 0,
      interior = 0;
    for (let i = 0; i < 530; i++) {
      const side = i < 64 ? 1 : i < 116 ? -1 : 0;
      f.step(dt, {
        x: side * 55,
        y: 0,
        angle: side * 9,
        gravityX: side * 0.6,
        gravityY: i % 2 ? 0.504 : 0.945,
        moving: !!side,
      });
      for (let j = f.wallCount; j < f.totalCount; j++) {
        const state = f.pAirborneStream[j];
        if (!state) continue;
        assert.equal(f.vx[j], 0);
        assert.ok(Math.abs(f.px[j] - 250) <= 6, vessel.styleId);
        if (state === 1) sky++;
        else interior++;
      }
      check(f);
    }
    assert.ok(sky && interior, vessel.styleId);
    assert.equal(f.count, f.target);
    assert.equal(f.pending + f.airborne + f.spilled, 0, vessel.styleId);
  }
});

test("demo strokes spill and return the same volume at different frame rates", () => {
  for (const fps of [20, 30, 60, 120]) {
    const step = 1 / fps;
    const f = createEndohFluid(
      vessels.find((v) => v.styleId === "cup"),
      0.5761,
      {
        fluidFineness: 500,
        fluidTimeScale: 50,
        fluidViscosity: 0.65,
        fluidSpoutHeight: 140,
      },
    );
    for (let i = 0; i < 1200 && !f.sleeping; i++) f.step(dt);
    assert.ok(f.sleeping);
    const motion = new VesselMotion();
    const stroke = createShake();
    let active = true,
      mist = false,
      stream = false;
    for (let i = 0; i < fps * 35; i++) {
      if (active) active = stroke(i ? step : 0, 50, motion, f);
      motion.step(step);
      f.step(step, motion);
      assert.equal(f.count, 271);
      mist ||= f.mistPool.some((p) => p.active);
      stream ||= f.airborne > 0;
      if (!active && f.sleeping) break;
    }
    assert.ok(mist && stream && f.sleeping, String(fps));
    assert.equal(f.returned, f.dissolved);
    check(f);
  }
});
