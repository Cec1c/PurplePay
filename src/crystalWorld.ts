import Matter, { type Body } from "matter-js";
import { createCrystalWorld, makeCrystal } from "../shared/crystals";
import { insideChamber } from "../shared/sand";
import type { VesselDefinition } from "./vessels";

// In shallow basins, four stacked pairs overlap before the first solver
// step. Place the second four in the wings of the two available rows.
export function spawnCrystal(
  id: string,
  amount: number,
  vessel: VesselDefinition,
  index: number,
) {
  if (vessel.styleId === "birdbath" && vessel.spawn) {
    const spawn = { ...vessel.spawn, gap: 50, spread: index < 4 ? 60 : 166 };
    return makeCrystal(id, amount, { ...vessel, spawn }, index % 4);
  }
  return makeCrystal(id, amount, vessel, index);
}

// The shared solver catches escaped centres. A fast collision in a full
// layer can still push a rotating corner through an 8-unit rail for one
// frame. Keep an interior *pose*, including rotation, for those contacts.
export function createContainedWorld(vessel: VesselDefinition) {
  const engine = createCrystalWorld(vessel);
  const poses = new WeakMap<Body, { x: number; y: number; angle: number }>();
  Matter.Events.on(engine, "afterUpdate", () => {
    for (const body of Matter.Composite.allBodies(engine.world)) {
      if (body.isStatic || body.isSleeping) continue;
      const previous = poses.get(body);
      if (
        body.vertices.every((point) => insideChamber(point, vessel.chamber))
      ) {
        const pose = previous ?? { x: 0, y: 0, angle: 0 };
        pose.x = body.position.x;
        pose.y = body.position.y;
        pose.angle = body.angle;
        if (!previous) poses.set(body, pose);
      } else if (previous) {
        Matter.Body.setPosition(body, previous);
        Matter.Body.setAngle(body, previous.angle);
        Matter.Body.setVelocity(body, {
          x: -body.velocity.x * 0.12,
          y: -body.velocity.y * 0.12,
        });
        Matter.Body.setAngularVelocity(body, body.angularVelocity * 0.35);
      }
    }
  });
  return engine;
}
