import { crystalRadius, crystalSeed, crystalVertices } from "./crystals.ts";
import type { VesselDefinition } from "./vessels.ts";
import type { VesselMotion } from "./vesselMotion.ts";

type Point = { x: number; y: number };
export function insideChamber(
  point: Point,
  chamber: VesselDefinition["chamber"],
) {
  let inside = false;
  for (let i = 0, j = chamber.length - 1; i < chamber.length; j = i++) {
    const [x, y] = chamber[i],
      [px, py] = chamber[j];
    if (
      y > point.y !== py > point.y &&
      point.x < ((px - x) * (point.y - y)) / (py - y) + x
    )
      inside = !inside;
  }
  return inside;
}
export type Grain = Point & {
  vx: number;
  vy: number;
  home: Point;
  size: number;
  shade: number;
};
/** Visual grains retain their receipt identity throughout dispersion and reunion. */
export class SandCluster {
  readonly id: string;
  readonly grains: Grain[];
  dispersion = 0;
  active = true;
  private initialized = false;
  constructor(id: string, amount: number, homes?: Point[]) {
    this.id = id;
    const vertices = crystalVertices(id, amount);
    const count = homes?.length || Math.round(75 + crystalRadius(amount) * 6);
    this.grains = Array.from({ length: count }, (_, i) => {
      const edge = i % vertices.length;
      const a = vertices[edge],
        b = vertices[(edge + 1) % vertices.length];
      const t = crystalSeed(`${id}:sand-t:${i}`),
        r = Math.sqrt(crystalSeed(`${id}:sand-r:${i}`));
      return {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        home: homes?.[i] || {
          x: (a.x * (1 - t) + b.x * t) * r,
          y: (a.y * (1 - t) + b.y * t) * r,
        },
        size: homes
          ? 0.5 + crystalSeed(`${id}:size:${i}`) * 0.8
          : 1 + crystalSeed(`${id}:size:${i}`) * 1.35,
        shade: i % 5,
      };
    });
  }
  step(
    anchor: Point & { angle: number },
    motion: VesselMotion,
    chamber: VesselDefinition["chamber"],
    reduced = false,
  ) {
    const dt = 1 / 60;
    const energy = reduced
      ? 0
      : Math.min(
          1,
          Math.hypot(motion.vx, motion.vy) / 250 +
            Math.abs(motion.angularVelocity) / 100,
        );
    const burst = Math.max(0, energy - this.dispersion);
    this.dispersion = reduced
      ? 0
      : Math.max(energy, this.dispersion - dt * 0.3);
    const sin = Math.sin(anchor.angle),
      cos = Math.cos(anchor.angle);
    let maxError = 0;
    for (let i = 0; i < this.grains.length; i++) {
      const grain = this.grains[i];
      const target = {
        x: anchor.x + grain.home.x * cos - grain.home.y * sin,
        y: anchor.y + grain.home.x * sin + grain.home.y * cos,
      };
      if (!this.initialized || reduced) {
        grain.x = target.x;
        grain.y = target.y;
        grain.vx = grain.vy = 0;
      } else {
        grain.vx += burst * (grain.home.x * 4 - motion.vx * 0.55);
        grain.vy +=
          burst * (grain.home.y * 2 - 55 - Math.abs(motion.vx) * 0.25);
        const spring = 38 * (1 - this.dispersion) ** 3 + 0.65;
        const drag = Math.exp(-dt * (this.dispersion > 0.3 ? 2.8 : 10));
        grain.vx =
          (grain.vx +
            ((target.x - grain.x) * spring -
              motion.accelerationX * this.dispersion * 0.04) *
              dt) *
          drag;
        grain.vy =
          (grain.vy +
            ((target.y - grain.y) * spring + this.dispersion * 38) * dt) *
          drag;
        grain.x += grain.vx * dt;
        grain.y += grain.vy * dt;
      }
      if (!insideChamber(grain, chamber)) {
        let distance = Infinity,
          closest = target;
        for (let j = 0; j < chamber.length; j++) {
          const [x, y] = chamber[j],
            [nx, ny] = chamber[(j + 1) % chamber.length];
          const dx = nx - x,
            dy = ny - y;
          const t = Math.max(
            0,
            Math.min(
              1,
              ((grain.x - x) * dx + (grain.y - y) * dy) / (dx * dx + dy * dy),
            ),
          );
          const px = x + dx * t,
            py = y + dy * t,
            d = Math.hypot(grain.x - px, grain.y - py);
          if (d < distance) {
            distance = d;
            const length = Math.hypot(dx, dy);
            const candidate = {
              x: px - (dy / length) * 1.8,
              y: py + (dx / length) * 1.8,
            };
            closest = insideChamber(candidate, chamber)
              ? candidate
              : { x: px + (dy / length) * 1.8, y: py - (dx / length) * 1.8 };
          }
        }
        grain.x = closest.x;
        grain.y = closest.y;
        grain.vx *= 0.25;
        grain.vy *= 0.25;
      }
      maxError = Math.max(
        maxError,
        Math.hypot(grain.x - target.x, grain.y - target.y),
        Math.abs(grain.vx),
        Math.abs(grain.vy),
      );
    }
    this.initialized = true;
    this.active = !reduced && (this.dispersion > 0 || maxError > 0.12);
  }
}

export function createSandBed(vessel: VesselDefinition) {
  const homes: Point[] = [];
  const left = Math.min(...vessel.chamber.map(([x]) => x));
  const right = Math.max(...vessel.chamber.map(([x]) => x));
  for (let i = 0; i < 250; i++) {
    const x =
      left + 7 + crystalSeed(`${vessel.id}:bed-x:${i}`) * (right - left - 14);
    let floor = -Infinity;
    for (let j = 0; j < vessel.chamber.length; j++) {
      const [ax, ay] = vessel.chamber[j],
        [bx, by] = vessel.chamber[(j + 1) % vessel.chamber.length];
      if (ax !== bx && x >= Math.min(ax, bx) && x <= Math.max(ax, bx))
        floor = Math.max(floor, ay + ((by - ay) * (x - ax)) / (bx - ax));
    }
    const y = floor - 6 - crystalSeed(`${vessel.id}:bed-y:${i}`) ** 2 * 14;
    if (insideChamber({ x, y }, vessel.chamber)) homes.push({ x, y });
  }
  return new SandCluster("ambient-bed", 0, homes);
}
