import type { FluidSettings } from "./fluidSettings.ts";
import { normalizeFluidSettings } from "./fluidSettings.ts";
import type { VesselDefinition } from "./vessels.ts";

export const VIEW_W = 500,
  VIEW_H = 520,
  SKY_PAD = 110,
  FIELD_H = VIEW_H + SKY_PAD;
export const MAX_FLUID = 2000;
const BASE_GRAVITY = 0.25,
  BASE_VISCOSITY = 0.085,
  SUB_DT = 0.42,
  MAX_SPEED = 10.8;
const safeCounts: Partial<Record<string, number>> = {
  cup: 940,
  bowl: 1010,
  birdbath: 530,
  cola: 920,
  coffee: 785,
};
export type FluidVessel = Pick<
  VesselDefinition,
  "chamber" | "top" | "bottom" | "path"
> & { id: string; styleId?: string };
export type FluidPose = {
  x: number;
  y: number;
  angle: number;
  gravityX: number;
  gravityY: number;
  moving: boolean;
};
const rest: FluidPose = {
  x: 0,
  y: 0,
  angle: 0,
  gravityX: 0,
  gravityY: 0.7,
  moving: false,
};
export function calibrateVessel(v: FluidVessel) {
  // Personal shapes retain the project capacity ID, but have their own geometry.
  const shapeId = v.styleId ?? v.id;
  const c = v.chamber;
  let area = 0;
  for (let i = 0; i < c.length; i++) {
    const [x, y] = c[i],
      [nx, ny] = c[(i + 1) % c.length];
    area += x * ny - y * nx;
  }
  const rimWidth = c[1][0] - c[0][0];
  const calibrated = Math.max(1, Math.round(Math.abs(area) / 2 / 60));
  return {
    ...v,
    openTop: rimWidth >= 90,
    fullParticles: Object.hasOwn(safeCounts, shapeId)
      ? safeCounts[shapeId]!
      : calibrated,
  };
}
type Chamber = ReturnType<typeof calibrateVessel>;
const FINENESS_TIERS = {
  500: {
    id: 500,
    label: "标准 500",
    countScale: 0.5,
    h: 20.6,
    restDensity: 1.82,
    pressureK: 1.15,
    nearPressureK: 0.56,
    wallInnerOff: 6.8,
    wallInnerStep: 7.2,
    wallOuterOff: 14.5,
    wallOuterStep: 8.6,
    wallMinDistSq: 24,
    spawnSpacing: 9.4,
    spawnRowStep: 8.2,
    renderRMult: 1.2,
    renderThresh: 0.245,
    rimWallTrim: 15,
    rimSkipOff: 14,
    rimYOff: 12.5,
    wallClampPad: 4.0,
    pourSpaceSingle: 9.0,
    pourSpaceWide: 4.8,
    pourLaneOff: 5.5,
    greetDrops: 8,
  },
  1000: {
    id: 1000,
    label: "细腻 1000",
    countScale: 1.0,
    h: 15.6,
    restDensity: 1.8,
    pressureK: 1.44,
    nearPressureK: 0.58,
    wallInnerOff: 5.2,
    wallInnerStep: 5.5,
    wallOuterOff: 11.0,
    wallOuterStep: 6.6,
    wallMinDistSq: 13,
    spawnSpacing: 6.9,
    spawnRowStep: 6.0,
    renderRMult: 1.18,
    renderThresh: 0.255,
    rimWallTrim: 12,
    rimSkipOff: 11,
    rimYOff: 11,
    wallClampPad: 3.2,
    pourSpaceSingle: 6.6,
    pourSpaceWide: 3.5,
    pourLaneOff: 4.2,
    greetDrops: 14,
  },
  1400: {
    id: 1400,
    label: "极致 1400",
    countScale: 1.4,
    h: 13.2,
    restDensity: 1.82,
    pressureK: 1.62,
    nearPressureK: 0.6,
    wallInnerOff: 4.4,
    wallInnerStep: 4.6,
    wallOuterOff: 9.2,
    wallOuterStep: 5.5,
    wallMinDistSq: 9.5,
    spawnSpacing: 5.8,
    spawnRowStep: 5.05,
    renderRMult: 1.18,
    renderThresh: 0.26,
    rimWallTrim: 10,
    rimSkipOff: 9.5,
    rimYOff: 10,
    wallClampPad: 2.7,
    pourSpaceSingle: 5.5,
    pourSpaceWide: 2.9,
    pourLaneOff: 3.5,
    greetDrops: 20,
  },
};
export function chamberSpanAtY(vessel: FluidVessel, y: number) {
  const ch = vessel.chamber;
  if (y <= ch[0][1]) return [ch[0][0], ch[1][0]];
  const xs = [];
  for (let i = 1; i < ch.length; i++) {
    const [x0, y0] = ch[i];
    const [x1, y1] = ch[(i + 1) % ch.length];
    if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
      xs.push(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0));
    }
  }
  if (xs.length >= 2) {
    return [Math.min(...xs), Math.max(...xs)];
  }
  return [244, 256];
}

export function createEndohFluid(
  shape: FluidVessel,
  initialRatio: number,
  settings: Partial<FluidSettings> = {},
) {
  const vessel = calibrateVessel(shape);
  let tuning = normalizeFluidSettings(settings);
  const activeTier = FINENESS_TIERS[tuning.fluidFineness];
  const {
    h: SMOOTH_H,
    restDensity: REST_DENSITY,
    pressureK: PRESSURE_K,
    nearPressureK: NEAR_PRESSURE_K,
  } = activeTier;
  const SMOOTH_H_SQ = SMOOTH_H ** 2,
    INV_H = 1 / SMOOTH_H;
  const fullCount = Math.min(
    MAX_FLUID,
    Math.round(vessel.fullParticles * activeTier.countScale),
  );
  const MAX_PARTICLES = MAX_FLUID + 1300;
  const GRID_COLS = Math.ceil(VIEW_W / SMOOTH_H) + 1,
    GRID_ROWS = Math.ceil(FIELD_H / SMOOTH_H) + 1;
  const gridHead = new Int32Array(GRID_COLS * GRID_ROWS),
    gridNext = new Int32Array(MAX_PARTICLES);
  let viscosityMult = tuning.fluidViscosity,
    motion = rest;
  let seed = 12345;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function getSpoutY(v: Chamber) {
    return Math.max(-SKY_PAD + 22, v.top - tuning.fluidSpoutHeight);
  }
  const px = new Float32Array(MAX_PARTICLES);
  const py = new Float32Array(MAX_PARTICLES);
  const vx = new Float32Array(MAX_PARTICLES);
  const vy = new Float32Array(MAX_PARTICLES);
  const ax = new Float32Array(MAX_PARTICLES);
  const ay = new Float32Array(MAX_PARTICLES);
  const rho = new Float32Array(MAX_PARTICLES);
  const isWall = new Uint8Array(MAX_PARTICLES);
  const pHeat = new Float32Array(MAX_PARTICLES);

  // 0 = active, 1 = outside the vessel, 2 = waiting at the spout.
  // Only active particles with no stream flag use local coordinates and the SPH grid.
  const pState = new Uint8Array(MAX_PARTICLES);
  const pSpillTime = new Float32Array(MAX_PARTICLES);
  const pFade = new Float32Array(MAX_PARTICLES);
  const pMistTick = new Float32Array(MAX_PARTICLES);

  // Free fall stays in world space above (1) and inside (2) the mouth until contact.
  const pAirborneStream = new Uint8Array(MAX_PARTICLES);

  let mCos = 1.0,
    mSin = 0.0,
    mTx = 0.0,
    mTy = 0.0;
  function syncMotionTrig() {
    const rad = (motion.angle * Math.PI) / 180;
    mCos = Math.cos(rad);
    mSin = Math.sin(rad);
    mTx = motion.x;
    mTy = motion.y;
  }
  function localToWorldX(lx: number, ly: number) {
    return 250 + mTx + (lx - 250) * mCos - (ly - 270) * mSin;
  }
  function localToWorldY(lx: number, ly: number) {
    return 270 + mTy + (lx - 250) * mSin + (ly - 270) * mCos;
  }
  function worldToLocalX(wx: number, wy: number) {
    const rx = wx - mTx - 250;
    const ry = wy - mTy - 270;
    return 250 + rx * mCos + ry * mSin;
  }
  function worldToLocalY(wx: number, wy: number) {
    const rx = wx - mTx - 250;
    const ry = wy - mTy - 270;
    return 270 - rx * mSin + ry * mCos;
  }

  let wallCount = 0;
  let totalCount = 0;
  let simStepsTotal = 0;
  let totalDissolvedCount = 0;
  let totalReturnedCount = 0;
  const returnSpoutQueue: number[] = [];
  const MAX_MIST = 48;
  const mistPool = Array.from({ length: MAX_MIST }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    age: 0,
    life: 0.45,
    r0: 2.4,
    r1: 9.5,
  }));
  let mistCursor = 0;

  function spawnMistPuff(
    x: number,
    y: number,
    ivx = 0,
    ivy = 0.6,
    scale = 1.0,
  ) {
    const m = mistPool[mistCursor];
    mistCursor = (mistCursor + 1) % MAX_MIST;
    m.active = true;
    m.x = Math.max(10, Math.min(VIEW_W - 10, x + (random() - 0.5) * 5));
    m.y = Math.max(10, Math.min(VIEW_H - 10, y + (random() - 0.5) * 4));
    m.vx = ivx * 0.28 + (random() - 0.5) * 12;
    m.vy = Math.max(6, Math.abs(ivy) * 4.2 + 9 + random() * 9);
    m.age = 0;
    m.life = (0.38 + random() * 0.24) * scale;
    m.r0 = (2.2 + random() * 1.4) * scale;
    m.r1 = (8.5 + random() * 4.2) * scale;
  }
  const bubbles = Array.from({ length: 14 }, (_, i) => ({
    x: 180 + ((i * 23) % 140),
    y: 260 + ((i * 31) % 140),
    r: 0.95 + (i % 4) * 0.3,
    vy: 0.22 + (i % 5) * 0.07,
    phase: i * 1.17,
  }));
  function addWallPoint(x: number, y: number) {
    if (totalCount >= MAX_PARTICLES - MAX_FLUID) return;
    const minDistSq = activeTier.wallMinDistSq;
    for (let i = 0; i < wallCount; i++) {
      const dx = px[i] - x,
        dy = py[i] - y;
      if (dx * dx + dy * dy < minDistSq) return;
    }
    px[totalCount] = x;
    py[totalCount] = y;
    vx[totalCount] = 0;
    vy[totalCount] = 0;
    ax[totalCount] = 0;
    ay[totalCount] = 0;
    rho[totalCount] = REST_DENSITY * 1.12;
    isWall[totalCount] = 1;
    pHeat[totalCount] = 0;
    pState[totalCount] = 0;
    pFade[totalCount] = 1.0;
    pAirborneStream[totalCount] = 0;
    totalCount++;
    wallCount++;
  }

  function addWallSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    step: number,
  ) {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.round(dist / step));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      addWallPoint(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
  }

  function buildVesselWalls(vessel: Chamber) {
    wallCount = 0;
    totalCount = 0;
    const ch = vessel.chamber;
    const t = activeTier;

    for (let k = 1; k < ch.length; k++) {
      let [x0, y0] = ch[k];
      let [x1, y1] = ch[(k + 1) % ch.length];
      if (vessel.openTop) {
        const minWallY = vessel.top + t.rimWallTrim;
        if (y0 < minWallY && y1 >= minWallY) {
          const frac = (minWallY - y0) / (y1 - y0);
          x0 = x0 + (x1 - x0) * frac;
          y0 = minWallY;
        } else if (y1 < minWallY && y0 >= minWallY) {
          const frac = (minWallY - y1) / (y0 - y1);
          x1 = x1 + (x0 - x1) * frac;
          y1 = minWallY;
        }
      }
      const dx = x1 - x0,
        dy = y1 - y0;
      const len = Math.hypot(dx, dy) || 1;

      const nx = dy / len,
        ny = -dx / len;
      addWallSegment(
        x0 + nx * t.wallInnerOff,
        y0 + ny * t.wallInnerOff,
        x1 + nx * t.wallInnerOff,
        y1 + ny * t.wallInnerOff,
        t.wallInnerStep,
      );
      addWallSegment(
        x0 + nx * t.wallOuterOff,
        y0 + ny * t.wallOuterOff,
        x1 + nx * t.wallOuterOff,
        y1 + ny * t.wallOuterOff,
        t.wallOuterStep,
      );
    }
  }

  function spawnFluidParticle(
    x: number,
    y: number,
    ivx: number,
    ivy: number,
    heat = 0,
  ) {
    if (totalCount >= MAX_PARTICLES || totalCount - wallCount >= MAX_FLUID)
      return false;
    const i = totalCount++;
    px[i] = x;
    py[i] = y;
    vx[i] = ivx;
    vy[i] = ivy;
    ax[i] = 0;
    ay[i] = 0;
    rho[i] = REST_DENSITY;
    isWall[i] = 0;
    pHeat[i] = heat;
    pState[i] = 0;
    pSpillTime[i] = 0;
    pFade[i] = 1.0;
    pMistTick[i] = 0;
    pAirborneStream[i] = 0;
    return true;
  }

  function spawnSettledFluid(vessel: Chamber, count: number) {
    const spacing = activeTier.spawnSpacing;
    const rowStep = activeTier.spawnRowStep;
    let spawned = 0;
    const bottomY = vessel.bottom - 5.5;
    for (let row = 0; row < 120 && spawned < count; row++) {
      const y = bottomY - row * rowStep;
      if (y < vessel.top + 10) break;
      const [lx, rx] = chamberSpanAtY(vessel, y);
      const stagger = row & 1 ? spacing * 0.5 : 0;
      const startX = lx + 5.5 + stagger;
      const endX = rx - 5.5;
      if (endX <= startX) continue;
      for (let x = startX; x <= endX && spawned < count; x += spacing) {
        const jitter = Math.sin(spawned * 12.9898) * 0.25;
        spawnFluidParticle(x + jitter, y + jitter * 0.4, 0, 0, 0);
        spawned++;
      }
    }
    while (spawned < count) {
      const y = lip + 5 + random() * Math.max(0, floor - lip - 10),
        [l, r] = chamberSpanAtY(vessel, y);
      spawnFluidParticle(l + (r - l) * random(), y, 0, 0);
      spawned++;
    }

    for (let s = 0; s < 22; s++) {
      stepSPH(0, BASE_GRAVITY, vessel, 0.78, SUB_DT);
      for (let i = wallCount; i < totalCount; i++) {
        vx[i] *= 0.8;
        vy[i] *= 0.8;
      }
    }
  }
  const hoverStir = { active: false, x: 250, y: 260, vx: 0, vy: 0 };

  const floor =
    Math.min(vessel.bottom, Math.max(...vessel.chamber.map((p) => p[1]))) -
    0.25;
  const lip = vessel.chamber[0][1];
  function clampInsideChamber(i: number, vessel: Chamber) {
    const top = vessel.openTop ? -SKY_PAD + 12 : lip;
    if (py[i] > floor) {
      py[i] = floor;
      if (vy[i] > 0) vy[i] *= -0.22;
    }
    if (py[i] < top) {
      py[i] = top;
      if (vy[i] < 0) vy[i] *= -0.2;
    }
    const x = px[i],
      y = py[i];
    const side =
      x < vessel.chamber[0][0] ? -1 : x > vessel.chamber[1][0] ? 1 : 0;
    if (vessel.openTop && y <= vessel.top + activeTier.rimYOff) {
      if (side && (side * vx[i] > 0.15 || y < lip)) {
        pState[i] = 1;
        pSpillTime[i] = 0;
        pMistTick[i] = 0;
        pFade[i] = 1;
        const lateral =
          side * Math.min(2.7, Math.max(0.95, side * vx[i] * 0.68));
        const vertical = Math.max(-2.7, vy[i] * 0.55);
        px[i] = localToWorldX(x, y);
        py[i] = localToWorldY(x, y);
        vx[i] = lateral * mCos - vertical * mSin;
        vy[i] = lateral * mSin + vertical * mCos;
        pHeat[i] = Math.max(pHeat[i], 0.62);
        return;
      }
      if (y < lip) return;
    }
    const [lx, rx] = chamberSpanAtY(vessel, py[i]);
    const minX = lx,
      maxX = rx;
    const upperWallZone =
      vessel.openTop &&
      py[i] < vessel.top + (vessel.bottom - vessel.top) * 0.78;
    if (px[i] < minX) {
      px[i] = minX;
      if (upperWallZone && vx[i] < -1.85) {
        const [lxUp] = chamberSpanAtY(vessel, Math.max(vessel.top, py[i] - 14));
        const flareSlope = Math.max(0.1, Math.min(0.95, (lx - lxUp) / 14));
        const impact = Math.abs(vx[i]);
        vy[i] = Math.max(-5.2, vy[i] - Math.min(1.9, (impact - 1.35) * 0.34));
        const tangentVx = -Math.abs(vy[i]) * flareSlope;
        vx[i] =
          py[i] < vessel.top + 34
            ? Math.min(-1.05, tangentVx - 0.45)
            : Math.min(tangentVx, vx[i] * -0.05);
      } else if (vx[i] < 0) {
        vx[i] *= -0.24;
      }
    } else if (px[i] > maxX) {
      px[i] = maxX;
      if (upperWallZone && vx[i] > 1.85) {
        const [, rxUp] = chamberSpanAtY(
          vessel,
          Math.max(vessel.top, py[i] - 14),
        );
        const flareSlope = Math.max(0.1, Math.min(0.95, (rxUp - rx) / 14));
        const impact = Math.abs(vx[i]);
        vy[i] = Math.max(-5.2, vy[i] - Math.min(1.9, (impact - 1.35) * 0.34));
        const tangentVx = Math.abs(vy[i]) * flareSlope;
        vx[i] =
          py[i] < vessel.top + 34
            ? Math.max(1.05, tangentVx + 0.45)
            : Math.max(tangentVx, vx[i] * -0.05);
      } else if (vx[i] > 0) {
        vx[i] *= -0.24;
      }
    }
  }

  // Endoh quadratic kernel. Only local fluid and walls participate in the grid.
  function stepSPH(
    gx: number,
    gy: number,
    vessel: Chamber,
    dtScale = 1.0,
    subDtBase = SUB_DT,
  ) {
    const N = totalCount;
    if (N <= wallCount) return;
    syncMotionTrig();
    const dt = subDtBase * dtScale;
    const stepFrac = dt / 0.88;
    const realDtStep = (1 / 60) * stepFrac;

    const gridSize = GRID_COLS * GRID_ROWS;
    gridHead.fill(-1, 0, gridSize);
    for (let i = 0; i < N; i++) {
      if (i >= wallCount && (pState[i] !== 0 || pAirborneStream[i] !== 0))
        continue;
      let cx = (px[i] * INV_H) | 0;
      let cy = ((py[i] + SKY_PAD) * INV_H) | 0;
      if (cx < 0) cx = 0;
      else if (cx >= GRID_COLS) cx = GRID_COLS - 1;
      if (cy < 0) cy = 0;
      else if (cy >= GRID_ROWS) cy = GRID_ROWS - 1;
      const cell = cy * GRID_COLS + cx;
      gridNext[i] = gridHead[cell];
      gridHead[cell] = i;
    }

    // Density pass.
    const rimSkipY = vessel.top + activeTier.rimSkipOff;
    const isOpenTop = Boolean(vessel.openTop);
    const effVisc = BASE_VISCOSITY * viscosityMult;
    const cohesionFloor = -(0.025 + Math.min(2.0, viscosityMult) * 0.07);
    for (let i = wallCount; i < N; i++) {
      if (pState[i] !== 0 || pAirborneStream[i] !== 0) continue;
      let d = 1.0;
      const xi = px[i],
        yi = py[i];
      let cx = (xi * INV_H) | 0;
      let cy = ((yi + SKY_PAD) * INV_H) | 0;
      if (cx < 0) cx = 0;
      else if (cx >= GRID_COLS) cx = GRID_COLS - 1;
      if (cy < 0) cy = 0;
      else if (cy >= GRID_ROWS) cy = GRID_ROWS - 1;
      const x0 = cx > 0 ? cx - 1 : 0;
      const x1 = cx + 1 < GRID_COLS ? cx + 1 : GRID_COLS - 1;
      const y0 = cy > 0 ? cy - 1 : 0;
      const y1 = cy + 1 < GRID_ROWS ? cy + 1 : GRID_ROWS - 1;
      for (let ny = y0; ny <= y1; ny++) {
        const rowOff = ny * GRID_COLS;
        for (let nx = x0; nx <= x1; nx++) {
          for (let j = gridHead[rowOff + nx]; j !== -1; j = gridNext[j]) {
            if (j === i) continue;
            const wallJ = isWall[j] === 1;
            if (isOpenTop && wallJ && yi <= rimSkipY) continue;
            const dx = xi - px[j],
              dy = yi - py[j];
            const r2 = dx * dx + dy * dy;
            if (r2 < SMOOTH_H_SQ) {
              const q = 1.0 - Math.sqrt(r2) * INV_H;
              d += (wallJ ? 1.18 : 1.0) * q * q;
            }
          }
        }
      }
      rho[i] = d;
    }

    for (let i = wallCount; i < N; i++) {
      const stateI = pState[i];
      if (stateI === 2) continue;

      if (pAirborneStream[i] !== 0) {
        ax[i] = 0;
        ay[i] = BASE_GRAVITY;
        continue;
      }
      if (stateI === 1) {
        ax[i] = 0;
        ay[i] = BASE_GRAVITY;
        continue;
      }

      let fx = gx;
      let fy = gy;
      const xi = px[i],
        yi = py[i];
      const vxi = vx[i],
        vyi = vy[i];
      const ri = rho[i];

      let cx = (xi * INV_H) | 0;
      let cy = ((yi + SKY_PAD) * INV_H) | 0;
      if (cx < 0) cx = 0;
      else if (cx >= GRID_COLS) cx = GRID_COLS - 1;
      if (cy < 0) cy = 0;
      else if (cy >= GRID_ROWS) cy = GRID_ROWS - 1;
      const x0 = cx > 0 ? cx - 1 : 0;
      const x1 = cx + 1 < GRID_COLS ? cx + 1 : GRID_COLS - 1;
      const y0 = cy > 0 ? cy - 1 : 0;
      const y1 = cy + 1 < GRID_ROWS ? cy + 1 : GRID_ROWS - 1;

      for (let ny = y0; ny <= y1; ny++) {
        const rowOff = ny * GRID_COLS;
        for (let nx = x0; nx <= x1; nx++) {
          for (let j = gridHead[rowOff + nx]; j !== -1; j = gridNext[j]) {
            if (j === i) continue;
            const wallJ = isWall[j] === 1;
            if (isOpenTop && wallJ && yi <= rimSkipY) continue;
            const dx = xi - px[j],
              dy = yi - py[j];
            const r2 = dx * dx + dy * dy;
            if (r2 < SMOOTH_H_SQ && r2 > 1e-6) {
              const r = Math.sqrt(r2);
              const q = 1.0 - r * INV_H;
              const invR = 1.0 / r;

              let pSum = ri + rho[j] - 2.0 * REST_DENSITY;
              if (wallJ) {
                if (pSum < 0) pSum = 0;
                pSum *= 1.58;
              } else if (pSum < cohesionFloor) {
                pSum = cohesionFloor;
              }
              const near = q * q * NEAR_PRESSURE_K * (wallJ ? 2.2 : 1.0);
              const pForce = (PRESSURE_K * pSum * q + near) * invR;
              fx += dx * pForce;
              fy += dy * pForce;

              const visc = (wallJ ? effVisc * 0.42 : effVisc) * q;
              fx += (vx[j] - vxi) * visc;
              fy += (vy[j] - vyi) * visc;
            }
          }
        }
      }

      if (hoverStir.active && !motion.moving) {
        const mdx = xi - hoverStir.x,
          mdy = yi - hoverStir.y;
        const mr2 = mdx * mdx + mdy * mdy;
        const stirR = 40;
        if (mr2 < stirR * stirR) {
          const w = 1.0 - Math.sqrt(mr2) / stirR;
          fx += hoverStir.vx * w * 0.24;
          fy += hoverStir.vy * w * 0.2;
        }
      }

      ax[i] = fx;
      ay[i] = fy;
    }

    // Symplectic Euler with world-to-local handoff on contact.
    const viscDampShift =
      Math.max(0, Math.min(1, (viscosityMult - 0.2) / 1.8)) * 0.0045;
    const dampMain = Math.pow(
      0.9972 - viscDampShift - settleDrag,
      stepFrac * 2.0,
    );
    const dampLow = Math.pow(0.945, stepFrac * 2.0);
    const heatDecay = Math.pow(0.986, stepFrac * 2.0);
    const rimL = vessel.chamber[0][0] - 4;
    const rimR = vessel.chamber[1][0] + 4;
    const dissolveY = Math.min(VIEW_H - 22, vessel.bottom + 42);
    const fadeStartY = dissolveY - 82;
    const touchDistSq = SMOOTH_H * 1.15 * (SMOOTH_H * 1.15);

    for (let i = wallCount; i < N; i++) {
      const st = pState[i];
      if (st === 2) continue;

      const airMode = pAirborneStream[i];
      if (airMode !== 0) {
        let nvx = 0;
        let nvy = vy[i] + ay[i] * dt;
        if (nvy > 4.35) nvy = 4.35;
        let nx = px[i] + nvx * dt;
        let ny = py[i] + nvy * dt;
        if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
          nx = 250;
          ny = getSpoutY(vessel);
          nvx = 0;
          nvy = 3.2;
        }
        px[i] = nx;
        py[i] = ny;
        vx[i] = nvx;
        vy[i] = nvy;
        pFade[i] = 1.0;

        const lx = worldToLocalX(nx, ny);
        const ly = worldToLocalY(nx, ny);

        if (airMode === 1 && ly >= vessel.top + 6) {
          if (lx >= rimL + 2 && lx <= rimR - 2) {
            pAirborneStream[i] = 2;
          } else {
            pAirborneStream[i] = 0;
            pState[i] = 1;
            pSpillTime[i] = 0;
            pFade[i] = 1.0;
            pMistTick[i] = 0;
            if (pHeat[i] > 0.002) pHeat[i] *= heatDecay;
            else pHeat[i] = 0;
            continue;
          }
        }

        if (pAirborneStream[i] === 2) {
          const [spanL, spanR] = chamberSpanAtY(
            vessel,
            Math.min(Math.max(ly, vessel.top), vessel.bottom - 2),
          );
          let hitVessel =
            ly >= vessel.bottom - 12 || lx <= spanL + 4 || lx >= spanR - 4;
          if (!hitVessel) {
            let cx = (lx * INV_H) | 0;
            let cy = ((ly + SKY_PAD) * INV_H) | 0;
            if (cx < 0) cx = 0;
            else if (cx >= GRID_COLS) cx = GRID_COLS - 1;
            if (cy < 0) cy = 0;
            else if (cy >= GRID_ROWS) cy = GRID_ROWS - 1;
            const gx0 = cx > 0 ? cx - 1 : 0;
            const gx1 = cx + 1 < GRID_COLS ? cx + 1 : GRID_COLS - 1;
            const gy0 = cy > 0 ? cy - 1 : 0;
            const gy1 = cy + 1 < GRID_ROWS ? cy + 1 : GRID_ROWS - 1;
            for (let gny = gy0; gny <= gy1 && !hitVessel; gny++) {
              const rowOff = gny * GRID_COLS;
              for (let gnx = gx0; gnx <= gx1 && !hitVessel; gnx++) {
                for (
                  let j = gridHead[rowOff + gnx];
                  j !== -1;
                  j = gridNext[j]
                ) {
                  if (isWall[j] === 1) continue;
                  const dx = lx - px[j],
                    dy = ly - py[j];
                  if (dx * dx + dy * dy < touchDistSq) {
                    hitVessel = true;
                    break;
                  }
                }
              }
            }
          }
          if (hitVessel) {
            pAirborneStream[i] = 0;
            px[i] = Math.max(spanL + 4, Math.min(spanR - 4, lx));
            py[i] = Math.min(vessel.bottom - 4, Math.max(vessel.top + 4, ly));
            const lvx = nvx * mCos + nvy * mSin;
            const lvy = -nvx * mSin + nvy * mCos;
            vx[i] = lvx * 0.42;
            vy[i] = lvy * 0.36;
            clampInsideChamber(i, vessel);
          }
        } else if (ny >= dissolveY) {
          pAirborneStream[i] = 0;
          pState[i] = 1;
          pSpillTime[i] = 0;
        }

        if (pHeat[i] > 0.002) pHeat[i] *= heatDecay;
        else pHeat[i] = 0;
        continue;
      }

      let nvx = (vx[i] + ax[i] * dt) * dampMain;
      let nvy = (vy[i] + ay[i] * dt) * dampMain;

      if (st === 1) {
        pSpillTime[i] += realDtStep;
        pHeat[i] = Math.max(pHeat[i], 0.56);

        nvx = vx[i];
        nvy = vy[i] + BASE_GRAVITY * dt;
      }
      const sp2 = nvx * nvx + nvy * nvy;
      if (st === 0 && sp2 < 0.032) {
        nvx *= dampLow;
        nvy *= dampLow;
      } else if (st === 0 && sp2 > MAX_SPEED * MAX_SPEED) {
        const s = MAX_SPEED / Math.sqrt(sp2);
        nvx *= s;
        nvy *= s;
      }

      let nx = px[i] + nvx * dt;
      let ny = py[i] + nvy * dt;
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
        nx = 250;
        ny = Math.max(26, vessel.top - 18);
        nvx = 0;
        nvy = 1.5;
        pState[i] = 0;
        pAirborneStream[i] = 0;
        pFade[i] = 1.0;
      }

      px[i] = nx;
      py[i] = ny;
      vx[i] = nvx;
      vy[i] = nvy;

      if (pState[i] === 0) {
        pFade[i] = 1.0;
        clampInsideChamber(i, vessel);
      } else if (pState[i] === 1) {
        const yProg = Math.max(
          0,
          Math.min(1, (ny - fadeStartY) / Math.max(20, dissolveY - fadeStartY)),
        );
        const sideDist = Math.min(nx - 18, VIEW_W - 18 - nx);
        const xProg = Math.max(0, Math.min(1, (48 - sideDist) / 48));
        const tProg = Math.max(0, Math.min(1, (pSpillTime[i] - 1.65) / 0.55));
        const fadeProg = Math.max(yProg, xProg, tProg);
        pFade[i] = Math.max(0, 1.0 - fadeProg * fadeProg);

        if (fadeProg > 0.18) {
          pMistTick[i] += realDtStep;
          if (pMistTick[i] >= 0.085) {
            pMistTick[i] = 0;
            spawnMistPuff(nx, ny, nvx, nvy, 0.85);
          }
        }

        if (
          ny >= dissolveY ||
          nx <= 18 ||
          nx >= VIEW_W - 18 ||
          pFade[i] <= 0.04 ||
          pSpillTime[i] >= 2.25
        ) {
          spawnMistPuff(nx, ny, nvx, nvy, 1.1);
          pState[i] = 2;
          pAirborneStream[i] = 0;
          pFade[i] = 0;
          pSpillTime[i] = 0;
          vx[i] = 0;
          vy[i] = 0;
          px[i] = 250;
          py[i] = -200;
          returnSpoutQueue.push(i);
          totalDissolvedCount++;
        }
      }

      if (pHeat[i] > 0.002) pHeat[i] *= heatDecay;
      else pHeat[i] = 0;
    }
    simStepsTotal++;
  }

  function countFor(ratio: number) {
    return Math.round(Math.min(1, Math.max(0, ratio)) * fullCount);
  }
  let target = countFor(initialRatio),
    carry = 0,
    emission = 0,
    lane = 1;
  let calmSeconds = 0,
    idleSeconds = 0,
    settleDrag = 0,
    sleeping = false;
  let level = vessel.bottom,
    tilt = 0,
    avgSpeed = 0,
    peakSpeed = 0,
    airborne = 0,
    spilled = 0;
  function wake() {
    sleeping = false;
    calmSeconds = idleSeconds = settleDrag = 0;
  }
  function local(i: number) {
    return !pState[i] && !pAirborneStream[i];
  }
  function ripple(x: number, speed: number) {
    // A crystal displaces the surface laterally. Never disturb the overhead stream.
    if (!Number.isFinite(x + speed) || speed <= 0) return;
    wake();
    const strength = Math.min(0.8, speed * 0.13);
    for (let i = wallCount; i < totalCount; i++) {
      if (!local(i)) continue;
      const dx = (px[i] - x) / 32;
      const dy = (py[i] - level) / 25;
      const weight = Math.max(0, 1 - dx * dx - dy * dy);
      vx[i] += 2 * dx * weight * strength;
    }
  }
  function applyDragImpulse(speed: number) {
    if (Math.abs(speed) <= 12 || !Number.isFinite(speed)) return;
    wake();
    const impulse =
      Math.max(-2.1, Math.min(2.1, -speed * 0.062)) *
      Math.max(0.45, tuning.fluidTimeScale / 100);
    const midY = vessel.top + (vessel.bottom - vessel.top) * 0.72;
    for (let i = wallCount; i < totalCount; i++)
      if (local(i) && py[i] < midY) {
        vx[i] +=
          impulse *
          Math.max(
            0.3,
            1 - (py[i] - vessel.top) / Math.max(30, midY - vessel.top),
          );
      }
  }
  function applySloshWhip(dir: 1 | -1) {
    wake();
    const v = vessel;
    let minY = v.bottom;
    for (let i = wallCount; i < totalCount; i++) {
      if (pState[i] === 0 && pAirborneStream[i] === 0 && py[i] < minY)
        minY = py[i];
    }
    const depth = Math.max(36, v.bottom - minY);
    const activeBandY = minY + depth * 0.68;
    const mouthHalfW = (v.chamber[1][0] - v.chamber[0][0]) * 0.5;
    const latBoost = Math.min(9.8, 6.4 + mouthHalfW * 0.024);
    for (let i = wallCount; i < totalCount; i++) {
      if (pState[i] === 0 && pAirborneStream[i] === 0 && py[i] < activeBandY) {
        const surfFactor = Math.max(
          0.3,
          1 - (py[i] - minY) / Math.max(28, activeBandY - minY),
        );
        const leadBias =
          (dir > 0 ? px[i] - 250 : 250 - px[i]) / Math.max(55, mouthHalfW);
        const crestFactor =
          surfFactor *
          (0.84 + Math.max(-0.12, Math.min(0.45, leadBias * 0.48)));
        vx[i] += dir * (latBoost + random() * 0.8) * crestFactor;
      }
    }
  }
  function hoverStirAt(x: number, y: number, dx: number, dy: number) {
    if (motion.moving) return;
    wake();
    Object.assign(hoverStir, {
      x,
      y,
      vx: Math.max(-3, Math.min(3, dx)),
      vy: Math.max(-2, Math.min(2, dy)),
      active: true,
    });
  }
  function pour(i: number, wide: boolean, returning: boolean) {
    lane = -lane;
    px[i] =
      250 +
      lane * activeTier.pourLaneOff * (wide ? 0.92 : 0.32) +
      (random() - 0.5) * 0.8;
    py[i] = getSpoutY(vessel);
    vx[i] = 0;
    vy[i] = (returning ? 3.1 : 3.6) + random() * 0.25;
    pState[i] = 0;
    pAirborneStream[i] = 1;
    pHeat[i] = 0.72;
    pFade[i] = 1;
    pSpillTime[i] = pMistTick[i] = 0;
  }
  function adjustVolume() {
    const n = totalCount - wallCount;
    if (n > target) {
      const remove = Math.max(1, Math.ceil((n - target) * 0.06));
      totalCount -= remove;
      for (let j = returnSpoutQueue.length - 1; j >= 0; j--)
        if (returnSpoutQueue[j] >= totalCount) returnSpoutQueue.splice(j, 1);
      return;
    }
    const pending = target - n + returnSpoutQueue.length;
    if (!pending) {
      emission = 0;
      return;
    }
    const wide = pending > 20 * activeTier.countScale && vessel.openTop;
    emission += Math.max(
      0.08,
      (3.4 * 2 * SUB_DT * tuning.fluidTimeScale) /
        100 /
        (wide ? activeTier.pourSpaceWide : activeTier.pourSpaceSingle),
    );
    // Large external balance jumps also fill from below, keeping the pour finite.
    const bulk = Math.max(0, Math.floor((target - n - 60) / 32));
    for (let j = 0; j < bulk; j++) {
      const y = Math.max(lip + 8, level - 4),
        [l, r] = chamberSpanAtY(vessel, y);
      spawnFluidParticle(
        l + 4 + random() * Math.max(0, r - l - 8),
        Math.min(floor, y),
        0,
        0,
      );
    }
    while (emission >= 1) {
      const idx = returnSpoutQueue.pop();
      if (idx !== undefined) {
        pour(idx, wide, true);
        totalReturnedCount++;
      } else if (
        totalCount - wallCount < target &&
        spawnFluidParticle(250, 0, 0, 0)
      )
        pour(totalCount - 1, wide, false);
      else break;
      emission--;
    }
  }
  function setRatio(ratio: number) {
    const next = countFor(ratio);
    if (target !== next) {
      target = next;
      wake();
    }
  }
  function impact(fraction: number) {
    wake();
    // SSE and the payment acknowledgment can arrive in either order. Reuse
    // surface drops for the visual impulse without crediting the volume twice.
    if (totalCount - wallCount < target) return;
    let drops = Math.max(
      3,
      Math.min(activeTier.greetDrops, Math.round(fullCount * fraction)),
    );
    for (let i = totalCount - 1; i >= wallCount && drops > 0; i--)
      if (local(i) && py[i] < level + 36) {
        pState[i] = 2;
        pFade[i] = 0;
        returnSpoutQueue.push(i);
        drops--;
      }
  }
  const peaks = new Float32Array(14);
  function measure() {
    let count = 0,
      speed = 0,
      left = 0,
      right = 0,
      nl = 0,
      nr = 0;
    peakSpeed = airborne = spilled = 0;
    peaks.fill(vessel.bottom);
    for (let i = wallCount; i < totalCount; i++) {
      if (pState[i] === 1) spilled++;
      if (pAirborneStream[i]) airborne++;
      if (!local(i)) continue;
      const v = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i]);
      count++;
      speed += v;
      peakSpeed = Math.max(peakSpeed, v);
      const bin = Math.min(
        peaks.length - 1,
        Math.max(0, Math.floor((px[i] / VIEW_W) * peaks.length)),
      );
      peaks[bin] = Math.min(peaks[bin], py[i]);
      if (px[i] < 250) {
        left += py[i];
        nl++;
      } else {
        right += py[i];
        nr++;
      }
    }
    avgSpeed = count ? speed / count : 0;
    tilt = nl > 3 && nr > 3 ? left / nl - right / nr : 0;
    const highest = Math.min(...peaks);
    let sum = 0,
      bins = 0;
    for (const y of peaks)
      if (y < vessel.bottom && y < highest + 40) {
        sum += y;
        bins++;
      }
    level = bins
      ? Math.max(vessel.top, sum / bins - activeTier.spawnRowStep / 2)
      : vessel.bottom;
  }
  function reset() {
    carry = emission = 0;
    returnSpoutQueue.length = 0;
    totalCount = wallCount;
    motion = rest;
    wake();
    for (const puff of mistPool) puff.active = false;
    spawnSettledFluid(vessel, target);
    measure();
  }
  function step(dt: number, pose: FluidPose = rest) {
    motion = pose;
    if (pose.moving) {
      wake();
      hoverStir.active = false;
    }
    if (sleeping) return;
    dt = Math.min(0.1, Math.max(0, dt));
    carry += dt * 60;
    const rate = tuning.fluidTimeScale / 100;
    while (carry >= 1 - 1e-8) {
      carry -= 1;
      adjustVolume();
      // At 150%, four substeps limit travel to 3.41 px (smallest kernel radius 13.2 px).
      const steps = rate > 1 ? 4 : rate > 0.65 ? 3 : 2;
      for (let k = 0; k < steps; k++)
        stepSPH(
          (motion.gravityX / 0.7) * BASE_GRAVITY,
          Math.max(0.72, Math.min(1.35, motion.gravityY / 0.7)) * BASE_GRAVITY,
          vessel,
          rate,
          (SUB_DT * 2) / steps,
        );
      hoverStir.vx *= 0.72;
      hoverStir.vy *= 0.72;
      if (Math.hypot(hoverStir.vx, hoverStir.vy) < 0.05)
        hoverStir.active = false;
      for (const bubble of bubbles) {
        bubble.y -= bubble.vy * rate;
        if (bubble.y < vessel.top + 18)
          bubble.y = vessel.bottom - 16 - random() * 40;
      }
    }
    let mist = false;
    for (const m of mistPool)
      if (m.active) {
        m.age += dt;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        m.active = m.age < m.life;
        mist ||= m.active;
      }
    measure();
    const free =
      !motion.moving &&
      !hoverStir.active &&
      totalCount - wallCount === target &&
      !airborne &&
      !spilled &&
      !returnSpoutQueue.length &&
      !mist;
    idleSeconds = free ? idleSeconds + dt : 0;
    settleDrag = Math.min(
      vessel.openTop ? 0.16 : 0.88,
      Math.max(0, idleSeconds * rate - 1.5) * (vessel.openTop ? 0.06 : 0.16),
    );
    const quiet =
      free && avgSpeed < 0.07 && peakSpeed < 0.3 && Math.abs(tilt) < 4.5;
    calmSeconds = quiet ? calmSeconds + dt : 0;
    if (calmSeconds >= 3 - 1e-8) sleeping = true;
  }
  buildVesselWalls(vessel);
  reset();
  return {
    vessel,
    activeTier,
    fullCount,
    wallCount,
    px,
    py,
    vx,
    vy,
    pState,
    pAirborneStream,
    pHeat,
    pFade,
    mistPool,
    bubbles,
    get totalCount() {
      return totalCount;
    },
    get count() {
      return totalCount - wallCount;
    },
    get target() {
      return target;
    },
    get sleeping() {
      return sleeping;
    },
    get simSteps() {
      return simStepsTotal;
    },
    get airborne() {
      return airborne;
    },
    get spilled() {
      return spilled;
    },
    get dissolved() {
      return totalDissolvedCount;
    },
    get returned() {
      return totalReturnedCount;
    },
    get pending() {
      return returnSpoutQueue.length;
    },
    get level() {
      return level;
    },
    get tilt() {
      return tilt;
    },
    get avgSpeed() {
      return avgSpeed;
    },
    get peakSpeed() {
      return peakSpeed;
    },
    get spoutY() {
      return getSpoutY(vessel);
    },
    get viscosity() {
      return viscosityMult;
    },
    configure(patch: Partial<FluidSettings>) {
      tuning = normalizeFluidSettings({ ...tuning, ...patch });
      viscosityMult = tuning.fluidViscosity;
      wake();
    },
    step,
    reset,
    setRatio,
    impact,
    ripple,
    applyDragImpulse,
    applySloshWhip,
    hoverStir: hoverStirAt,
    wake,
  };
}
export type EndohFluid = ReturnType<typeof createEndohFluid>;
