import test from "node:test";
import assert from "node:assert/strict";
import { FlightSimulation } from "../shared/flight.ts";

test("mouse aim leads the nose, follows upward input and converges without overshoot", () => {
  const flight = new FlightSimulation();
  flight.look(12, -24);
  assert.equal(flight.heading, 0);
  assert.equal(flight.pitch, 0);
  flight.step(0.04, 0, 0);
  assert.ok(flight.heading > 0);
  assert.ok(flight.heading < flight.aimHeading);
  assert.ok(flight.pitch > flight.aimPitch);
  assert.ok(flight.pitch < 0 && flight.altitude > 4150);
  assert.ok(
    flight.project(flight.targets[0]).y > 0,
    "the horizon and targets move down as the nose rises",
  );
  for (let i = 0; i < 180; i++) {
    flight.step(0.04, 0, 0);
    assert.ok(flight.heading <= flight.aimHeading);
    assert.ok(flight.pitch >= flight.aimPitch);
    assert.ok(
      Math.abs(flight.yawVelocity) <= 0.65 &&
        Math.abs(flight.pitchVelocity) <= 0.5,
    );
  }
  assert.ok(Math.abs(flight.pitch - flight.aimPitch) < 0.0001);
  assert.ok(Math.abs(flight.heading - flight.aimHeading) < 0.0001);
  flight.look(0, 24);
  assert.equal(flight.aimPitch, 0);
});

test("flight hits require a completed target lock; cooldown and effect lifetimes are bounded", () => {
  const flight = new FlightSimulation();
  assert.equal(flight.fire(), true);
  assert.equal(flight.fire(), false);
  for (let i = 0; i < 25; i++) flight.step(0.04, 0, 0);
  assert.equal(flight.score, 0);
  assert.equal(flight.missiles.length, 0);
  assert.equal(flight.lock, 1);
  assert.equal(flight.fire(), true);
  assert.equal(
    flight.lock,
    1,
    "launching preserves lock until the target is destroyed",
  );
  for (let i = 0; i < 25; i++) flight.step(0.04, 0, 0);
  assert.equal(flight.score, 100);
  assert.equal(flight.hits, 1);
  assert.equal(flight.targets.filter((t) => t.alive).length, 2);
  for (let i = 0; i < 100; i++) flight.step(0.04, 0, 0);
  assert.equal(flight.targets.length, 3);
  assert.equal(flight.targets.filter((t) => t.alive).length, 3);
  assert.equal(flight.flashes.length, 0);
});

test("suspended frames cannot fast-forward flight or grow an unbounded scene", () => {
  const flight = new FlightSimulation();
  flight.step(600, 1, -1);
  assert.equal(flight.time, 0.05);
  for (let i = 0; i < 10000; i++) {
    flight.step(0.04, 1, -1);
    flight.fire();
  }
  assert.ok(flight.heading <= 1.6 && flight.pitch >= -0.85);
  assert.ok(Number.isFinite(flight.speed) && flight.altitude > 0);
  assert.equal(flight.targets.length, 3);
  assert.ok(flight.missiles.length <= 1 && flight.flashes.length <= 2);
});

test("selected target stays locked off-center and only changes explicitly or on death", () => {
  const flight = new FlightSimulation();
  for (let i = 0; i < 20; i++) flight.step(0.05, 0, 0);
  const selected = flight.lockId;
  flight.targets[0].x = 1;
  for (let i = 0; i < 20; i++) flight.step(0.05, 0, 0);
  assert.equal(flight.lockId, selected);
  assert.equal(flight.lock, 1);
  flight.switchTarget();
  assert.notEqual(flight.lockId, selected);
  assert.equal(flight.lock, 0);
});

test("cannon needs five hits, does not home, holds 300 rounds and reloads for two seconds", () => {
  const flight = new FlightSimulation();
  for (let shot = 1; shot <= 5; shot++) {
    flight.gunFiring = true;
    flight.step(0.001, 0, 0);
    flight.gunFiring = false;
    for (let i = 0; i < 5; i++) flight.step(0.04, 0, 0);
    assert.equal(flight.targets[0].hp, Math.max(0, 100 - shot * 22));
    assert.equal(flight.targets[0].alive, shot < 5);
  }
  assert.equal(flight.score, 100);
  flight.targets.forEach((t) => {
    t.x = 1.5;
    t.y = 0.7;
  });
  flight.gunFiring = true;
  while (flight.gunAmmo) flight.step(0.025, 0, 0);
  assert.equal(flight.gunShots, 300);
  assert.equal(flight.gunReload, 2);
  flight.gunFiring = false;
  for (let i = 0; i < 79; i++) flight.step(0.025, 0, 0);
  assert.equal(flight.gunAmmo, 0);
  flight.step(0.05, 0, 0);
  assert.equal(flight.gunAmmo, 300);
  assert.equal(flight.score, 100);
  assert.equal(flight.bullets.length, 0);
  const rate = new FlightSimulation();
  rate.gunFiring = true;
  for (let i = 0; i < 100; i++) rate.step(0.01, 0, 0);
  assert.ok(rate.gunShots >= 40 && rate.gunShots <= 41);
  assert.ok(rate.bullets.length <= 13);
});
