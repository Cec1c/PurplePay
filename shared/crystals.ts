import Matter from "matter-js";
import type { Body, Engine } from "matter-js";
import type { VesselDefinition } from "./vessels.ts";
import type { FluidSurface } from "./fluid.ts";
import type { VesselMotion } from "./vesselMotion.ts";
import { CRYSTALS_PER_LAYER } from "./crystalConstants.ts";

export { CRYSTALS_PER_LAYER };
const restingFrames = new WeakMap<Body, number>();
export function crystalRadius(amount: number) {
  // Area grows with amount; bounds keep small receipts selectable and large ones contained.
  return Math.min(
    22,
    Math.max(8, 6 + Math.sqrt(Math.max(amount, 0) / 10000) * 2.5),
  );
}
export function crystalVertices(id: string, amount: number) {
  // Orthographic projection of a regular cube. The hull also drives collision.
  const r = crystalRadius(amount),
    a = (Math.sqrt(3) * r) / 2;
  void id;
  return [
    { x: 0, y: -r },
    { x: a, y: -r / 2 },
    { x: a, y: r / 2 },
    { x: 0, y: r },
    { x: -a, y: r / 2 },
    { x: -a, y: -r / 2 },
  ];
}
export function crystalSeed(id: string) {
  let value = 2166136261;
  for (const c of id) value = Math.imul(value ^ c.charCodeAt(0), 16777619);
  // Avalanche nearby suffixes so adjacent facet indices do not look alike.
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967296;
}
export function createCrystalWorld(vessel: VesselDefinition) {
  const engine = Matter.Engine.create({
    enableSleeping: true,
    positionIterations: 8,
    velocityIterations: 8,
  });
  engine.gravity.y = 0.7;
  const walls = vessel.chamber.map(([x, y], i) => {
    const [nx, ny] = vessel.chamber[(i + 1) % vessel.chamber.length];
    return Matter.Bodies.rectangle(
      (x + nx) / 2,
      (y + ny) / 2,
      Math.hypot(nx - x, ny - y) + 6,
      8,
      {
        isStatic: true,
        angle: Math.atan2(ny - y, nx - x),
        friction: 0.18,
        frictionStatic: 0.025,
        restitution: 0.08,
      },
    );
  });
  Matter.Composite.add(engine.world, walls);
  // A discrete solver can tunnel through a thin wall under repeated high
  // acceleration. Keep the last interior position as a contact safety net.
  const lastInterior = new WeakMap<Body, { x: number; y: number }>();
  const inside = (x: number, y: number) => {
    let contained = false;
    const polygon = vessel.chamber;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [xi, yi] = polygon[i],
        [xj, yj] = polygon[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        contained = !contained;
    }
    return contained;
  };
  // Matter treats the persistent buoyancy force as a wake-up impulse. Allow
  // still crystals to sleep after contact resolution instead.
  Matter.Events.on(engine, "afterUpdate", () => {
    for (const body of Matter.Composite.allBodies(engine.world)) {
      if (body.isStatic) continue;
      if (inside(body.position.x, body.position.y))
        lastInterior.set(body, { ...body.position });
      else {
        const previous = lastInterior.get(body);
        if (previous) {
          Matter.Body.setPosition(body, previous);
          Matter.Body.setVelocity(body, {
            x: -body.velocity.x * 0.15,
            y: -body.velocity.y * 0.15,
          });
          Matter.Body.setAngularVelocity(body, body.angularVelocity * 0.5);
        }
      }
      if (body.isSleeping) continue;
      const resting = body.speed < 0.04 && body.angularSpeed < 0.003;
      const frames = resting ? (restingFrames.get(body) || 0) + 1 : 0;
      restingFrames.set(body, frames);
      if (frames >= body.sleepThreshold) {
        Matter.Sleeping.set(body, true);
        restingFrames.delete(body);
      }
    }
  });
  return engine;
}
export function makeCrystal(
  id: string,
  amount: number,
  vessel: VesselDefinition,
  index: number,
): Body {
  const radius = crystalRadius(amount);
  const seed = crystalSeed(id);
  const [left, right] = [vessel.chamber[0][0], vessel.chamber[1][0]];
  const available = Math.max(0, (right - left) / 2 - radius - 8);
  const body = Matter.Bodies.fromVertices(
    vessel.spawn
      ? vessel.spawn.x +
          ((index % 2) - 0.5) * vessel.spawn.spread +
          (seed - 0.5) * 8
      : 250 + (seed - 0.5) * available * 1.7,
    vessel.spawn
      ? vessel.spawn.y +
          Math.floor(index / 2) * vessel.spawn.gap +
          (seed - 0.5) * 6
      : vessel.top + 55 + radius + (index % 3) * 48,
    [crystalVertices(id, amount)],
    {
      label: id,
      angle: (seed - 0.5) * 1.8,
      restitution: 0.13,
      friction: 0.18,
      frictionStatic: 0.025,
      frictionAir: 0.018,
      density: 0.003,
      sleepThreshold: 70,
    },
  );
  return body;
}
function submergedFraction(body: Body, fluid: FluidSurface) {
  const surface = fluid.height(body.position.x);
  return Math.max(
    0,
    Math.min(
      1,
      (body.bounds.max.y - surface) / (body.bounds.max.y - body.bounds.min.y),
    ),
  );
}
export function immerseCrystal(
  body: Body,
  fluid: FluidSurface,
  gravity = { x: 0, y: 0.7 },
) {
  const submersion = submergedFraction(body, fluid);
  body.frictionAir = 0.018 + submersion * 0.045;
  body.friction = 0.18 - submersion * 0.1;
  if (submersion > 0 && !body.isSleeping) {
    const current = fluid.current(body.position.x, body.position.y);
    Matter.Body.applyForce(body, body.position, {
      x:
        current.x * body.mass * 0.0007 -
        body.mass * gravity.x * 0.001 * submersion * 0.58,
      y: -body.mass * gravity.y * 0.001 * submersion * 0.58,
    });
    Matter.Body.setAngularVelocity(
      body,
      body.angularVelocity * (1 - 0.055 * submersion),
    );
  }
  return submersion;
}

/** Rigid bodies live in the moving vessel's local frame. Matter gravity is in
 * 0.001 px/ms², so 1000 SVG units/s² is one gravity unit, not 9500. */
export function driveCrystalWorld(engine: Engine, motion: VesselMotion) {
  const clamp = (value: number, limit: number) =>
    Math.max(-limit, Math.min(limit, value));
  const angle = (motion.angle * Math.PI) / 180;
  const sin = Math.sin(angle),
    cos = Math.cos(angle);
  engine.gravity.x = 0.7 * sin;
  engine.gravity.y = 0.7 * cos;
  const frameX = -(motion.accelerationX * cos + motion.accelerationY * sin);
  const frameY = motion.accelerationX * sin - motion.accelerationY * cos;
  const omega = (motion.angularVelocity * Math.PI) / 180;
  const alpha = clamp((motion.angularAcceleration * Math.PI) / 180, 24);
  const moving =
    Math.abs(motion.vx) +
      Math.abs(motion.vy) +
      Math.abs(motion.angularVelocity) * 2 >
    0.15;
  for (const body of Matter.Composite.allBodies(engine.world)) {
    if (body.isStatic) continue;
    // Wake from actual vessel motion, even when consecutive gravity samples
    // differ too little to cross a threshold. Keep updating through reversals.
    if (moving) {
      Matter.Sleeping.set(body, false);
      restingFrames.delete(body);
    }
    if (body.isSleeping) continue;
    const x = body.position.x - 250,
      y = body.position.y - 270;
    const ax =
      frameX + alpha * y + omega * omega * x + 2 * omega * body.velocity.y * 60;
    const ay =
      frameY - alpha * x + omega * omega * y - 2 * omega * body.velocity.x * 60;
    // Buoyancy opposes ordinary gravity. A quick vessel acceleration is a
    // separate transient force: the liquid is also lagging behind the glass.
    Matter.Body.applyForce(body, body.position, {
      x: (body.mass * clamp(ax, 5000)) / 1_000_000,
      y: (body.mass * clamp(ay, 5000)) / 1_000_000,
    });
    body.torque -= (body.inertia * alpha) / 1_000_000;
  }
}
export function shakeCrystals(engine: Engine, strength = 1) {
  for (const body of Matter.Composite.allBodies(engine.world)) {
    if (body.isStatic) continue;
    Matter.Sleeping.set(body, false);
    restingFrames.delete(body);
    const seed = crystalSeed(body.label);
    Matter.Body.setVelocity(body, {
      x: (seed - 0.5) * 3 * strength,
      y: -(1.8 + seed) * strength,
    });
    Matter.Body.setAngularVelocity(body, (seed - 0.5) * 0.07 * strength);
  }
}
