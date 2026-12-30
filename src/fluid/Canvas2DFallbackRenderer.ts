import { VIEW_W, FIELD_H, SKY_PAD } from "../../shared/endohFluid";
import type { FluidFrame } from "./WebGLFluidRenderer";
export function createCanvas2DFallback(canvas: HTMLCanvasElement) {
  const ctx2d = canvas.getContext("2d")!;
  const MC = 150,
    MR = 189;
  let mask: Path2D | undefined;
  const scalar = new Float32Array((MC + 1) * (MR + 1));

  function render(
    w: number,
    h: number,
    _dpr: number,
    { fluid, colors, motionObj }: FluidFrame,
  ) {
    const {
      vessel,
      activeTier,
      totalCount,
      wallCount,
      px,
      py,
      pState,
      pFade,
      pAirborneStream,
      viscosity: viscosityMult,
    } = fluid;
    const SMOOTH_H = activeTier.h;

    ctx2d.setTransform(1, 0, 0, 1, 0, 0);
    ctx2d.clearRect(0, 0, w, h);
    const fluidN = totalCount - wallCount;
    if (fluidN <= 0) return;

    const sx = w / VIEW_W,
      sy = h / FIELD_H;
    const rad = (motionObj.angle * Math.PI) / 180;
    const c = Math.cos(rad),
      s = Math.sin(rad);
    const mx = motionObj.x,
      my = motionObj.y;
    ctx2d.save();
    ctx2d.scale(sx, sy);
    ctx2d.translate(0, SKY_PAD);

    // Clip the inside field to the moving glass, then composite the independent world stream.
    if (!mask) {
      mask = new Path2D(vessel.path);
      if (vessel.openTop)
        mask.rect(0, -SKY_PAD, VIEW_W, SKY_PAD + vessel.top + 8);
    }
    for (const worldPass of [false, true]) {
      if (worldPass && !fluid.airborne && !fluid.spilled) break;
      ctx2d.save();
      if (!worldPass) {
        const transform = new DOMMatrix()
          .translate(250 + mx, 270 + my)
          .rotate(motionObj.angle)
          .translate(-250, -270);
        const clip = new Path2D();
        clip.addPath(mask, transform);
        ctx2d.clip(clip);
      }
      scalar.fill(0);
      const R = SMOOTH_H * activeTier.renderRMult;
      const cellW = VIEW_W / MC,
        cellH = FIELD_H / MR;
      for (let i = wallCount; i < totalCount; i++) {
        if (pState[i] === 2) continue;
        const fd = pFade[i];
        if (fd <= 0.02) continue;
        const isWorld = pState[i] === 1 || pAirborneStream[i] !== 0;
        if (isWorld !== worldPass) continue;
        let wx, wy;
        if (isWorld) {
          wx = px[i];
          wy = py[i];
        } else {
          const dx = px[i] - 250,
            dy = py[i] - 270;
          wx = 250 + mx + dx * c - dy * s;
          wy = 270 + my + dx * s + dy * c;
        }
        const x = wx,
          y = wy + SKY_PAD;
        const rEff = R * (0.56 + 0.44 * fd);
        const gx0 = Math.max(0, Math.floor((x - rEff) / cellW));
        const gx1 = Math.min(MC, Math.ceil((x + rEff) / cellW));
        const gy0 = Math.max(0, Math.floor((y - rEff) / cellH));
        const gy1 = Math.min(MR, Math.ceil((y + rEff) / cellH));
        for (let gy = gy0; gy <= gy1; gy++) {
          const dy = gy * cellH - y;
          const off = gy * (MC + 1);
          for (let gx = gx0; gx <= gx1; gx++) {
            const dx = gx * cellW - x;
            const r2 = (dx * dx + dy * dy) / (rEff * rEff);
            if (r2 < 1.0) {
              const q = 1.0 - r2;
              scalar[off + gx] += q * q * q * 0.44 * fd;
            }
          }
        }
      }

      // Draw smooth vector iso-filled cells (linearly interpolated Marching Squares polygons)
      const T = activeTier.renderThresh - (0.032 * (viscosityMult - 0.2)) / 1.8;
      ctx2d.globalAlpha = 0.8 + 0.08 * viscosityMult;
      const grad = ctx2d.createLinearGradient(0, vessel.top, 0, vessel.bottom);
      grad.addColorStop(0, colors.mainHex);
      grad.addColorStop(1, colors.deepHex);
      ctx2d.fillStyle = grad;
      ctx2d.beginPath();
      const lerpIso = (v0: number, v1: number) =>
        Math.max(0, Math.min(1, (T - v0) / (v1 - v0 || 1e-5)));
      for (let gy = 0; gy < MR; gy++) {
        const y0 = gy * cellH - SKY_PAD,
          y1 = y0 + cellH;
        const r0 = gy * (MC + 1),
          r1 = r0 + (MC + 1);
        for (let gx = 0; gx < MC; gx++) {
          const v00 = scalar[r0 + gx],
            v10 = scalar[r0 + gx + 1];
          const v11 = scalar[r1 + gx + 1],
            v01 = scalar[r1 + gx];
          const mask =
            (v00 >= T ? 1 : 0) |
            (v10 >= T ? 2 : 0) |
            (v11 >= T ? 4 : 0) |
            (v01 >= T ? 8 : 0);
          if (mask === 0) continue;
          const x0 = gx * cellW,
            x1 = x0 + cellW;
          if (mask === 15) {
            ctx2d.rect(x0, y0, cellW, cellH);
            continue;
          }
          const pts = [];
          if (v00 >= T) pts.push([x0, y0]);
          if (v00 >= T !== v10 >= T)
            pts.push([x0 + lerpIso(v00, v10) * cellW, y0]);
          if (v10 >= T) pts.push([x1, y0]);
          if (v10 >= T !== v11 >= T)
            pts.push([x1, y0 + lerpIso(v10, v11) * cellH]);
          if (v11 >= T) pts.push([x1, y1]);
          if (v11 >= T !== v01 >= T)
            pts.push([x1 - lerpIso(v11, v01) * cellW, y1]);
          if (v01 >= T) pts.push([x0, y1]);
          if (v01 >= T !== v00 >= T)
            pts.push([x0, y1 - lerpIso(v01, v00) * cellH]);
          if (pts.length >= 3) {
            ctx2d.moveTo(pts[0][0], pts[0][1]);
            for (let k = 1; k < pts.length; k++)
              ctx2d.lineTo(pts[k][0], pts[k][1]);
            ctx2d.closePath();
          }
        }
      }
      ctx2d.fill();
      ctx2d.restore();
    }
    ctx2d.restore();
  }
  return {
    label: "Canvas2D HiDPI Vector AA",
    dispose() {
      canvas.width = canvas.height = 0;
    },

    render,
  };
}
