import {
  FIELD_H,
  SKY_PAD,
  VIEW_W,
  type EndohFluid,
  type FluidPose,
} from "../../shared/endohFluid";
import { createFluidContext, createWebGLRenderer } from "./WebGLFluidRenderer";
import { createCanvas2DFallback } from "./Canvas2DFallbackRenderer";

function rgb(hex: string) {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255].map((n) => n / 255);
}
export function mountFluidLayer(
  host: HTMLDivElement,
  fluid: EndohFluid,
  wake: () => void,
) {
  const canvas = document.createElement("canvas");
  const backup = document.createElement("canvas");
  const mask = document.createElement("canvas");
  const vessel = fluid.vessel;
  const outline = new Path2D(vessel.path);
  let context = createFluidContext(canvas);
  let gpu = createWebGLRenderer(context);
  let cpu: ReturnType<typeof createCanvas2DFallback> | null = null;
  let dirty = true;
  let dpr = 0;
  function releaseContext() {
    canvas.removeEventListener("webglcontextlost", lost);
    canvas.removeEventListener("webglcontextrestored", restored);
    if (context && !context.gl.isContextLost())
      context.gl.getExtension("WEBGL_lose_context")?.loseContext();
    context = null;
    canvas.width = mask.width = 0;
  }
  function fallback() {
    gpu?.dispose();
    gpu = null;
    // Only a browser-initiated loss can recover. Release the slot on permanent fallback.
    if (!context?.gl.isContextLost()) releaseContext();
    cpu ??= createCanvas2DFallback(backup);
    canvas.hidden = true;
    backup.hidden = false;
    dirty = true;
  }
  function lost(event: Event) {
    event.preventDefault();
    fallback();
    wake();
  }
  function restored() {
    gpu = createWebGLRenderer(context);
    if (gpu) {
      cpu?.dispose();
      cpu = null;
      backup.hidden = true;
      canvas.hidden = false;
    } else fallback();
    dirty = true;
    wake();
  }
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);
  host.replaceChildren(canvas, backup);
  backup.hidden = true;
  if (!gpu) fallback();
  const resize = () => {
    dirty = true;
    wake();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  window.addEventListener("resize", resize);
  const theme = new MutationObserver(wake);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  function resizeBuffers() {
    const factor = Math.min(
      1.2 * window.devicePixelRatio,
      4096 / Math.max(1, host.clientHeight),
    );
    const w = Math.max(1, Math.round(host.clientWidth * factor)),
      h = Math.max(1, Math.round((w * FIELD_H) / VIEW_W));
    dpr = w / VIEW_W;
    if (gpu) {
      canvas.width = w;
      canvas.height = h;
      if (gpu.allocateFbo(w, h)) {
        mask.width = w;
        mask.height = h;
        const ctx = mask.getContext("2d")!;
        ctx.scale(w / VIEW_W, h / FIELD_H);
        ctx.translate(0, SKY_PAD);
        ctx.fill(outline);
        if (vessel.openTop)
          ctx.fillRect(0, -SKY_PAD, VIEW_W, SKY_PAD + vessel.top + 8);
        gpu.uploadMask(mask);
      } else fallback();
    }
    if (cpu) {
      backup.width = w;
      backup.height = h;
    }
    host.dataset.renderer = (gpu ?? cpu)!.label;
    dirty = false;
  }
  return {
    draw(
      motionObj: FluidPose,
      skin: { color: string; light: string; deep: string },
    ) {
      if (dirty) resizeBuffers();
      const colors = {
        main: rgb(skin.color),
        light: rgb(skin.light),
        deep: rgb(skin.deep),
        mainHex: skin.color,
        deepHex: skin.deep,
      };
      const active = gpu ? canvas : backup;
      (gpu ?? cpu)!.render(active.width, active.height, dpr, {
        fluid,
        motionObj,
        colors,
        isLight: document.documentElement.dataset.theme === "light",
      });
      host.dataset.sleeping = String(fluid.sleeping);
    },
    dispose() {
      observer.disconnect();
      theme.disconnect();
      window.removeEventListener("resize", resize);
      gpu?.dispose();
      releaseContext();
      cpu?.dispose();
      host.replaceChildren();
    },
  };
}
