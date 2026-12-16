import type { FluidSurface } from "../shared/fluid";
import type { VesselDefinition } from "./vessels";

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const point = (x: number, y: number) => x.toFixed(2) + " " + y.toFixed(2);
const inset = 0.986;
export const wallInset = `translate(250 0) scale(${inset} 1) translate(-250 0)`;

// Use the same Bézier outline for the clip and the two liquid contacts.
// Measure the centre of the base once per shape, including thick glass.
// Hit-testing a detached path avoids layout reads during the animation.
export function innerWall(path: string, top: number, bottom: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const outline = new Path2D(path);
  let lo = bottom,
    hi = 520;
  for (let i = 0; i < 16; i++) {
    const y = (lo + hi) / 2;
    if (ctx.isPointInPath(outline, 250, y)) lo = y;
    else hi = y;
  }
  const sy = (bottom - top) / (lo - top);
  return {
    transform: `${wallInset} translate(0 ${top}) scale(1 ${sy}) translate(0 ${-top})`,
    contains(x: number, y: number) {
      // Intersect both clips. Raising the floor alone would push the
      // water through sloping walls that flare out towards the base.
      const px = 250 + (x - 250) / inset;
      return (
        ctx.isPointInPath(outline, px, y) &&
        ctx.isPointInPath(outline, px, top + (y - top) / sy)
      );
    },
  };
}

// All active shapes have a single symmetric chamber, ordered top right
// to bottom centre to top left. Interpolate at the actual point of contact.
function radiusAt(v: VesselDefinition, level: number) {
  const wall = v.chamber;
  let [x, y] = wall[1];
  if (level <= y) return x - 250;
  for (let i = 2; i < wall.length; i++) {
    const [nx, ny] = wall[i];
    if (level <= ny) return x - 250 + ((nx - x) * (level - y)) / (ny - y);
    if (nx <= 250) break;
    x = nx;
    y = ny;
  }
  return 0;
}

export function setWaterLevel(
  v: VesselDefinition,
  f: FluidSurface,
  level: number,
) {
  level = Number.isFinite(level) ? clamp(level, v.top, v.bottom) : v.bottom;
  const radius = Math.max(1, radiusAt(v, level));
  f.level = level;
  f.bottom = v.bottom;
  f.left = 250 - radius;
  f.right = 250 + radius;
}

export function projectWater(
  v: VesselDefinition,
  f: FluidSurface,
  opening: number,
  wall: ReturnType<typeof innerWall>,
) {
  const level = Number.isFinite(f.level)
    ? clamp(f.level, v.top, v.bottom)
    : v.bottom;
  const remaining = v.bottom - level;
  const width = f.right - f.left;
  const lift =
    Number.isFinite(width) && width > 0
      ? Math.min(4.2, remaining * 0.18, width * 0.032)
      : 0;
  const height = (x: number) => {
    const y = f.height(x);
    return clamp(Number.isFinite(y) ? y : level, v.top, v.bottom - 0.05);
  };
  opening = Number.isFinite(opening) ? clamp(opening, 0, 1) : 0;
  // Solve h(x) - capillarity = wall(x) independently on the two sides.
  // Bisection also works on shoulders where a tilted plane widens the pool.
  const contact = (side: number) => {
    let lo = 0,
      hi = v.right - 250;
    for (let i = 0; i < 13; i++) {
      const r = (lo + hi) / 2;
      const x = 250 + side * r,
        y = height(x) - lift;
      if (wall ? wall.contains(x, y) : r < radiusAt(v, y)) lo = r;
      else hi = r;
    }
    return 250 + (side * (lo + hi)) / 2;
  };
  const left = contact(-1),
    right = contact(1),
    span = right - left;
  // Open the narrow waterline just enough for the expanding rings, then
  // return to the shallow projection without changing the ledger level.
  const depth = Math.min(
    span * (0.018 + 0.088 * opening),
    remaining * 0.48,
    (v.rim?.ry ?? 18) * 0.82 + (level - v.top) * 0.4,
  );
  const far: string[] = [],
    near: string[] = [];
  // Cosine spacing spends more samples on the steep, wet edge of the lens.
  for (let i = 0; i < f.count; i++) {
    const theta = (Math.PI * i) / (f.count - 1);
    const x = left + (span * (1 - Math.cos(theta))) / 2;
    const wet = Math.exp(
      -Math.min(x - left, right - x) / Math.min(5, span * 0.09),
    );
    const y = height(x) - wet * lift;
    const arc = depth * Math.sin(theta);
    far.push(point(x, y - arc));
    near.push(point(x, y + arc));
  }
  const front = "M" + near.join("L"),
    back = "M" + far.join("L");
  const surface = back + "L" + near.reverse().join("L") + "Z";
  const close =
    "H" +
    v.right +
    "V" +
    (v.bottom + 2) +
    "H" +
    v.left +
    "V" +
    (height(left) - lift) +
    "Z";
  const angle =
    (Math.atan2(height(right) - height(left), span) * 180) / Math.PI;
  return {
    front,
    surface,
    volume: back + close,
    submerged: front + close,
    angle,
  };
}
