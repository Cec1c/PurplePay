import { createShake } from "./demo/shake";
import {
  normalizeFluidSettings,
  type FluidSettings,
} from "../shared/fluidSettings";
import { createEndohFluid, type EndohFluid } from "../shared/endohFluid";
import { mountFluidLayer } from "./fluid/FluidLayer";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import {
  Palette,
  Snowflake,
  MoveHorizontal,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { GlassPaint } from "./Glass";
import { Liquid, type LiquidPaint } from "./Liquid";
import { RipplePool } from "./ripples";
import { setWaterLevel, wallInset } from "./waterline";
import { chooseVessel, levelRatio, personalSkins } from "./vessels";
import type { VesselId, GlassDetail, PersonalSkinId } from "./vessels";
import type { Receipt } from "./types";
import { money } from "./api";
import { CRYSTALS_PER_LAYER } from "../shared/crystalConstants";
import { FluidSurface } from "../shared/fluid";
import { VesselMotion } from "../shared/vesselMotion";
import { useVesselDrag } from "./useVesselDrag";
import { ChunkErrorBoundary } from "./ChunkErrorBoundary";

const LazyCrystalBed = lazy(() =>
  import("./CrystalBed").then((m) => ({ default: m.CrystalBed })),
);

function GlassLayers({
  details = [],
  id,
}: {
  details?: GlassDetail[];
  id: string;
}) {
  return (
    <>
      {details.map((detail, i) => (
        <g key={i} className="vessel-glass-detail">
          <path d={detail.path} className="tube-shade" />
          <path d={detail.path} fill={`url(#${id}-glass)`} />
          <path
            d={detail.outline || detail.path}
            fill="none"
            stroke={`url(#${id}-edge)`}
            strokeWidth="2"
          />
          {detail.highlight && (
            <path d={detail.highlight} className="tube-highlight" />
          )}
          {detail.opening && (
            <>
              <ellipse {...detail.opening} className="tube-opening" />
              <ellipse
                {...detail.opening}
                rx={detail.opening.rx - 4}
                ry={detail.opening.ry - 3}
                className="tube-opening-inner"
              />
            </>
          )}
        </g>
      ))}
    </>
  );
}

function PerchedBird({
  x,
  y,
  scale,
  mirror,
  delay,
}: {
  x: number;
  y: number;
  scale: number;
  mirror?: boolean;
  delay: number;
}) {
  return (
    <g
      className="perched-bird"
      aria-hidden="true"
      pointerEvents="none"
      transform={`translate(${x} ${y}) scale(${mirror ? -scale : scale} ${scale})`}
      style={{ "--bird-delay": `${delay}s` } as React.CSSProperties}
    >
      <path
        className="bird-feet"
        d="M-7-9-8 0-15 2M-8 0-2 2M5-9 6 0 1 2M6 0 12 2"
      />
      <path className="bird-tail" d="M-19-21-44-31-31-12-12-10Z" />
      <path
        className="bird-body"
        d="M-27-22C-28-36-11-40 3-33C17-27 24-18 12-10C-2 0-24-7-27-22Z"
      />
      <path className="bird-wing" d="M-24-25Q-10-34 5-17Q-8-9-24-25Z" />
      <g transform="translate(7 -27)">
        <g className="bird-head">
          <path
            className="bird-body"
            d="M-7 4C-10-5-7-18 4-20C16-22 23-12 19-4L11 6Z"
          />
          <path className="bird-cheek" d="M3-7Q9-14 17-7Q11 2 3-7Z" />
          <path className="bird-beak" d="M19-10 31-5 19-2Z" />
          <circle className="bird-eye" cx="13" cy="-12" r="2" />
          <circle fill="#fff" cx="13.5" cy="-12.5" r=".6" />
        </g>
      </g>
    </g>
  );
}

export function Vessel({
  balance,
  goal,
  skinId,
  vesselStyle = "auto",
  impulse,
  impact = 0,
  shake = 0,
  fluidSettings,
  receipts = [],
  onReceipt,
  onAppearance,
  sediment = "crystal",
  onSediment,
  paused = false,
}: {
  balance: number;
  goal: number;
  skinId: PersonalSkinId;
  vesselStyle?: VesselId | "auto";
  impulse: number;
  impact?: number;
  shake?: number;
  fluidSettings?: Partial<FluidSettings>;
  receipts?: Receipt[];
  onAppearance?: () => void;
  onReceipt?: (receipt: Receipt) => void;
  sediment?: "crystal" | "sand";
  onSediment?: (mode: "crystal" | "sand") => void;
  paused?: boolean;
}) {
  const [layer, setLayer] = useState(0),
    [showAll, setShowAll] = useState(false);
  const layers = Math.max(1, Math.ceil(receipts.length / CRYSTALS_PER_LAYER));
  const visibleLayer = showAll ? Math.min(layer, layers - 1) : 0;
  const visibleReceipts = [...receipts]
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id))
    .slice(
      visibleLayer * CRYSTALS_PER_LAYER,
      (visibleLayer + 1) * CRYSTALS_PER_LAYER,
    );
  const vessel = chooseVessel(goal, balance, vesselStyle),
    skin = personalSkins.find((s) => s.id === skinId) || personalSkins[0];
  const id = useId().replaceAll(":", ""),
    liquid = useRef<LiquidPaint>(null),
    ripples = useRef(new RipplePool());
  const light = "var(--liquid-light)",
    color = "var(--liquid)",
    deep = "var(--liquid-deep)";
  const ratio = levelRatio(balance, goal);
  const target = Math.min(1, ratio);
  const fill = useRef(target);
  const fluid = useRef(new FluidSurface());
  const motion = useRef(new VesselMotion());
  const tuning = normalizeFluidSettings(fluidSettings);
  const endoh = tuning.fluidEngine === "endoh";
  const engine = useRef<EndohFluid | null>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof mountFluidLayer> | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const scale = useRef({ value: 1, velocity: 0 });
  const back = useRef<SVGGElement>(null);
  const mist = useRef<SVGGElement>(null);
  const glow = useRef<SVGGElement>(null);
  const spark = useRef<SVGGElement>(null);
  const vesselBody = useRef<SVGGElement>(null);
  const shadow = useRef<SVGEllipseElement>(null);
  const impactTarget = useRef<SVGRectElement>(null);
  const renderWake = useRef<() => void>(() => {});
  const wakePhysics = useRef<(() => void) | null>(null);
  const {
    svg: svgRef,
    onKeyDown,
    ...dragHandlers
  } = useVesselDrag(
    motion,
    () => renderWake.current(),
    Math.min(58, (vessel.left - 15) * 0.65),
    (speed) => engine.current?.applyDragImpulse(speed),
  );
  const [offscreen, setOffscreen] = useState(false);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) =>
      setOffscreen(!entry.isIntersecting),
    );
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  const asleep = paused || offscreen;
  const preview = !onAppearance;
  const targetScale = 1 + Math.min(0.2, Math.max(0, ratio - 1));
  useEffect(() => {
    if (!endoh || !canvasHost.current) return;
    const simulation = createEndohFluid(vessel, target, tuning);
    const display = mountFluidLayer(canvasHost.current, simulation, () =>
      renderWake.current(),
    );
    engine.current = simulation;
    renderer.current = display;
    renderWake.current();
    return () => {
      display.dispose();
      engine.current = null;
      renderer.current = null;
    };
  }, [endoh, vessel.styleId, tuning.fluidFineness]);
  useEffect(() => {
    engine.current?.configure(tuning);
    renderWake.current();
  }, [tuning.fluidTimeScale, tuning.fluidViscosity, tuning.fluidSpoutHeight]);
  function disturb(x: number, strength: number) {
    const f = fluid.current;
    if (!f.enabled || matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    ripples.current.strike(f, x, strength);
    engine.current?.ripple(x, strength / 15);
    renderWake.current();
  }
  const lastImpulse = useRef(impulse);
  useEffect(() => {
    if (!impulse || lastImpulse.current === impulse) return;
    lastImpulse.current = impulse;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      engine.current?.impact(levelRatio(impact, goal));
    disturb(250, 136);
    renderWake.current();
  }, [impulse, impact, goal]);
  const lastShake = useRef(shake);
  const waves = useRef<ReturnType<typeof createShake> | null>(null);
  useEffect(() => {
    if (lastShake.current === shake) return;
    lastShake.current = shake;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    waves.current = createShake();
    renderWake.current();
  }, [shake]);
  useEffect(() => {
    ripples.current.reset();
    motion.current.reset();
    fluid.current.reset();
  }, [vessel.styleId]);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    if (asleep) return;
    const sim = engine.current;
    if (sim) {
      const previous = sim.target;
      sim.setRatio(target);
      if (preview && sim.target !== previous) sim.reset();
    }
    let wasReduced = false;
    const requestedScale = scale.current;
    let scaling = false;
    function stepScale(dt: number, reduced: boolean) {
      const diff = targetScale - requestedScale.value;
      scaling =
        !reduced &&
        (Math.abs(diff) > 0.0004 || Math.abs(requestedScale.velocity) > 0.002);
      if (scaling) {
        requestedScale.velocity +=
          (54 * diff - 11.2 * requestedScale.velocity) * dt;
        requestedScale.value = Math.max(
          1,
          Math.min(1.2, requestedScale.value + requestedScale.velocity * dt),
        );
      } else {
        requestedScale.value = targetScale;
        requestedScale.velocity = 0;
      }
      if (stage.current)
        stage.current.style.transform =
          "scale(" + requestedScale.value.toFixed(4) + ")";
    }
    let frame = 0,
      last = 0;
    function render(now: number) {
      frame = 0;
      const dt = Math.min((now - (last || now)) / 1000, 0.05);
      last = now;
      const reduced = media.matches;
      const m = motion.current;
      if (
        reduced ||
        m.held ||
        !waves.current?.(dt, sim ? tuning.fluidTimeScale : 45, m, sim)
      )
        waves.current = null;
      m.step(dt, reduced);
      stepScale(dt, reduced);
      const transform = `translate(${m.x.toFixed(3)} ${m.y.toFixed(3)}) rotate(${m.angle.toFixed(3)} 250 270)`;
      back.current?.setAttribute("transform", transform);
      vesselBody.current?.setAttribute("transform", transform);
      shadow.current?.setAttribute(
        "transform",
        `translate(${(m.x * 0.4).toFixed(2)} 0)`,
      );
      // A steady hand holds an inclined vessel at rest. Pointer motion wakes
      // both solvers again, even if it starts after the loop has slept.
      const changing = m.held
        ? dt === 0 ||
          Math.abs(m.vx) + Math.abs(m.vy) + Math.abs(m.angularVelocity) > 0.015
        : m.moving;
      if (changing && !reduced) wakePhysics.current?.();
      if (sim) {
        if (reduced) {
          if (!wasReduced) sim.reset();
        } else
          sim.step(dt, m.moving === changing ? m : { ...m, moving: changing });
        wasReduced = reduced;
        renderer.current?.draw(m, skin);
        for (const ref of [spark, glow])
          if (ref.current) {
            ref.current.setAttribute(
              "transform",
              `translate(250 ${sim.spoutY})`,
            );
            ref.current.style.opacity = String(
              sim.airborne || sim.pending ? 1 : 0,
            );
          }
        if (mist.current)
          for (let i = 0; i < sim.mistPool.length; i++) {
            const node = mist.current.children[i] as SVGCircleElement;
            const puff = sim.mistPool[i];
            if (!puff.active) {
              if (node.style.opacity !== "0") node.style.opacity = "0";
              continue;
            }
            const fraction = puff.age / puff.life;
            node.setAttribute("cx", String(puff.x));
            node.setAttribute("cy", String(puff.y));
            node.setAttribute(
              "r",
              String(puff.r0 + (puff.r1 - puff.r0) * fraction),
            );
            node.style.opacity = String(0.32 * (1 - fraction));
          }
      }

      fill.current +=
        (target - fill.current) *
        (reduced || preview ? 1 : 1 - Math.exp(-dt * 2.6));
      if (Math.abs(fill.current - target) < 0.0005) fill.current = target;
      const level =
        sim?.level ??
        vessel.bottom - fill.current * (vessel.bottom - vessel.top);
      const f = fluid.current;
      f.enabled = !reduced && target > 0.002;
      setWaterLevel(vessel, f, level);
      const slope = sim
        ? -sim.tilt / Math.max(1, (f.right - f.left) / 2)
        : -m.gravityX / m.gravityY;
      const tilt = Math.max(-0.3, Math.min(0.3, slope));
      f.tilt(tilt, dt);
      f.step(dt);
      // Viscous loss in the narrow neck and a softer tail after contact.
      const damping = Math.exp(
        -dt * (0.48 + Math.max(0, 1 - (f.right - f.left) / 150)),
      );
      for (let i = 0; i < f.count; i++) f.velocities[i] *= damping;
      const activity = f.activity;
      const rippling = ripples.current.step(dt, f.enabled);
      liquid.current?.paint(f, ripples.current);
      // The drop target inherits the vessel transform, even during a drag.
      impactTarget.current?.setAttribute("y", String(level));
      const stillMoving =
        scaling ||
        waves.current !== null ||
        (!reduced && changing) ||
        (sim
          ? !reduced && !sim.sleeping
          : rippling ||
            Math.abs(fill.current - target) > 0.0005 ||
            (f.enabled &&
              (activity > 0.015 || Math.abs(f.slope - tilt) > 0.001)));
      if (!document.hidden && stillMoving)
        frame = requestAnimationFrame(render);
    }
    frame = requestAnimationFrame(render);
    const resume = () => {
      if (document.hidden) return;
      cancelAnimationFrame(frame);
      last = 0;
      frame = requestAnimationFrame(render);
    };
    renderWake.current = () => {
      if (!frame && !document.hidden) {
        last = 0;
        frame = requestAnimationFrame(render);
      }
    };
    media.addEventListener("change", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancelAnimationFrame(frame);
      media.removeEventListener("change", resume);
      document.removeEventListener("visibilitychange", resume);
      renderWake.current = () => {};
    };
  }, [
    target,
    targetScale,
    vessel.styleId,
    vessel.top,
    vessel.bottom,
    asleep,
    preview,
    skin,
    endoh,
    tuning.fluidFineness,
    tuning.fluidTimeScale,
  ]);

  // Keep the glow on the static backdrop, independent of the wave solver.
  const depth = target * (vessel.bottom - vessel.top);
  return (
    <div
      className="vessel-scene"
      data-spectrum={Boolean(skin.animated)}
      data-skin={skin.id}
      data-engine={tuning.fluidEngine}
      data-overflow={ratio > 1}
      data-vessel={vessel.styleId}
      data-paused={asleep}
      data-empty={!target}
      style={
        {
          "--liquid": skin.animated
            ? "hsl(var(--spectrum-hue) 76% 66%)"
            : skin.color,
          "--liquid-light": skin.animated
            ? "hsl(var(--spectrum-hue) 100% 88%)"
            : skin.light,
          "--liquid-deep": skin.animated
            ? "hsl(var(--spectrum-hue) 61% 37%)"
            : skin.deep,
          "--glow-amount": target > 0 ? Math.min(1, 0.3 + target) : 0,
          "--water-depth": `${depth}px`,
          "--glow-color": skin.color,
          "--glow-radius": `${(vessel.right - vessel.left + 88) / 10}% ${(depth + 134) / 10.4}%`,
          "--glow-center": `${(vessel.bottom - depth / 2) / 5.2}%`,
        } as React.CSSProperties
      }
    >
      <div className="vessel-art">
        <div className="vessel-scale-stage" ref={stage}>
          <svg
            className="vessel-svg vessel-back"
            aria-hidden="true"
            viewBox="0 0 500 520"
          >
            <defs>
              <clipPath id={`${id}-clip`}>
                <path d={vessel.path} transform={wallInset} />
              </clipPath>
              <filter
                id={id + "-glow"}
                x="-100%"
                y="-100%"
                width="300%"
                height="300%"
              >
                <feGaussianBlur stdDeviation="6" />
              </filter>
              <GlassPaint id={id} latte={skin.id === "latte"} />
              <radialGradient id={`${id}-floor`}>
                <stop stopColor={color} stopOpacity=".25" />
                <stop offset=".45" stopColor={color} stopOpacity=".095" />
                <stop offset="1" stopColor={color} stopOpacity="0" />
              </radialGradient>
            </defs>
            <ellipse
              ref={shadow}
              className="vessel-floor-light"
              cx="250"
              cy="469"
              rx={(vessel.right - vessel.left) * 0.52}
              ry="26"
              fill={`url(#${id}-floor)`}
            />
            <g
              className="level-ruler"
              transform={`translate(${Math.min(452, vessel.right + (vessel.scaleOffset ?? 23))} 0)`}
            >
              {Array.from({ length: 21 }, (_, i) => (
                <path
                  key={i}
                  d={`M0 ${vessel.bottom - (i * (vessel.bottom - vessel.top)) / 20}h${i % 5 === 0 ? 12 : 5}`}
                />
              ))}
              <circle
                cx="0"
                cy={vessel.bottom - target * (vessel.bottom - vessel.top)}
                r="3.2"
                fill={light}
                stroke={deep}
              />
              {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                <g key={v} className="vessel-scale">
                  <text
                    x="18"
                    y={vessel.bottom - v * (vessel.bottom - vessel.top) + 4}
                  >
                    {v * 100}
                  </text>
                </g>
              ))}
            </g>
            {endoh && (
              <g ref={glow} className="vpSpoutGlow" opacity="0">
                <ellipse
                  rx="20"
                  ry="11"
                  fill={color}
                  filter={`url(#${id}-glow)`}
                />
                <ellipse rx="11" ry="3.5" fill={light} opacity=".72" />
              </g>
            )}
            <g className="vpBackBody" ref={back}>
              <g className="vessel-support" pointerEvents="none">
                {vessel.supports?.map((part, i) => (
                  <g key={i}>
                    <path d={part.path} className="support-body" />
                    {part.highlight && (
                      <path d={part.highlight} className="support-highlight" />
                    )}
                  </g>
                ))}
              </g>
              <GlassLayers details={vessel.backGlass} id={id} />
              <path
                d={vessel.shell?.path || vessel.path}
                fill={`url(#${id}-glass)`}
              />
              <path
                d={vessel.shell?.outline || vessel.shell?.path || vessel.path}
                fill="none"
                stroke={`url(#${id}-edge)`}
                strokeWidth="1.7"
              />

              {!endoh && (
                <g clipPath={`url(#${id}-clip)`}>
                  <Liquid ref={liquid} vessel={vessel} id={id}>
                    {import.meta.env.VITE_STATIC_DEMO === "1" &&
                      impulse > 0 && (
                        <g
                          key={impulse}
                          className="demo-gift"
                          pointerEvents="none"
                          aria-hidden="true"
                          style={
                            {
                              "--drop-start": vessel.top + "px",
                              "--drop-end": vessel.bottom - 23 + "px",
                            } as React.CSSProperties
                          }
                        >
                          <path d="M0 -17 14 -6 0 17 -14 -6Z" fill="#92ffe3" />
                          <path d="M-14 -6H14L0 17Z" fill="#49b1cd" />
                          <path
                            d="M0 -17 6 -6 0 17 -6 -6Z"
                            fill="white"
                            opacity=".54"
                          />
                        </g>
                      )}
                  </Liquid>
                </g>
              )}
            </g>
          </svg>
          {endoh && (
            <div className="fluid-layer" ref={canvasHost} aria-hidden="true" />
          )}
          <svg
            ref={svgRef}
            viewBox="0 0 500 520"
            className="vessel-svg"
            role="group"
            aria-label={`${vessel.name}，水位 ${(ratio * 100).toFixed(1)}%，当前余额 ${Number.isFinite(balance) ? money(balance) : "—"} 元`}
            {...dragHandlers}
            onPointerMove={(event) => {
              dragHandlers.onPointerMove(event);
              if (
                event.buttons ||
                event.pointerType !== "mouse" ||
                motion.current.moving ||
                !engine.current ||
                matchMedia("(prefers-reduced-motion: reduce)").matches
              )
                return;
              const box = event.currentTarget.getBoundingClientRect(),
                k = 500 / box.width;
              engine.current.hoverStir(
                (event.clientX - box.left) * k,
                (event.clientY - box.top) * k,
                event.movementX * k,
                event.movementY * k,
              );
              renderWake.current();
            }}
            onClick={(event) => {
              if (
                !event.detail ||
                !(event.target as Element).closest(".vessel-body") ||
                (event.target as Element).closest(".crystal-bed")
              )
                return;
              const screen = vesselBody.current?.getScreenCTM();
              if (!screen) return;
              const point = new DOMPoint(
                event.clientX,
                event.clientY,
              ).matrixTransform(screen.inverse());
              if (Number.isFinite(point.x) && Number.isFinite(point.y))
                disturb(point.x, 92);
            }}
          >
            <g
              className="vessel-body vpFrontBody"
              ref={vesselBody}
              tabIndex={0}
              role="group"
              aria-label={`拖拽摇晃${vessel.name}`}
              aria-describedby={`${id}-drag-hint`}
              onKeyDown={onKeyDown}
            >
              <path
                className="vessel-hit-path"
                fill="transparent"
                d={vessel.shell?.path || vessel.path}
              />
              <g clipPath={`url(#${id}-clip)`}>
                {onReceipt && visibleReceipts.length > 0 && (
                  <ChunkErrorBoundary silent>
                    <Suspense fallback={null}>
                      <LazyCrystalBed
                        key={`${vessel.styleId}:${visibleLayer}:${sediment}`}
                        mode={sediment}
                        receipts={visibleReceipts}
                        vessel={vessel}
                        impulse={impulse}
                        onSelect={onReceipt}
                        fluid={fluid}
                        motion={motion}
                        wakePhysics={wakePhysics}
                        wakeFluid={(x, speed) => {
                          engine.current?.ripple(x, speed);
                          renderWake.current();
                        }}
                        paused={asleep}
                      />
                    </Suspense>
                  </ChunkErrorBoundary>
                )}
              </g>
              <g pointerEvents="none">
                <g clipPath={`url(#${id}-clip)`}>
                  {vessel.ribs?.map((path, i) => (
                    <path key={i} d={path} className="vessel-rib" />
                  ))}
                </g>
                {vessel.lip ? (
                  <path className="glass-rim" d={vessel.lip} />
                ) : (
                  vessel.rim && (
                    <ellipse className="glass-rim" {...vessel.rim} />
                  )
                )}
                <GlassLayers details={vessel.frontGlass} id={id} />
                {vessel.birds?.map((bird, i) => (
                  <PerchedBird key={i} {...bird} />
                ))}
                <path
                  className="vessel-grip-outline"
                  d={vessel.shell?.outline || vessel.path}
                  fill="none"
                  pointerEvents="none"
                />
              </g>
              <rect
                ref={impactTarget}
                data-pool-target
                x="249.5"
                y={vessel.bottom - depth}
                width="1"
                height="1"
                fill="none"
                pointerEvents="none"
              />
            </g>
            {endoh && (
              <>
                <g ref={spark} className="vpSpoutSpark" opacity="0">
                  <path
                    d="M-8 0Q0 0 0-11Q0 0 8 0Q0 0 0 11Q0 0-8 0Z"
                    fill="white"
                  />
                </g>
                <g ref={mist} className="vpMistLayer" fill={light}>
                  {Array.from({ length: 48 }, (_, i) => (
                    <circle key={i} opacity=".8" />
                  ))}
                </g>
              </>
            )}
          </svg>
        </div>
      </div>
      <div className="vessel-tools">
        {onAppearance && (
          <button
            className="appearance-button"
            onClick={onAppearance}
            aria-label="更换容器外观"
          >
            <Palette size={16} />
            外观 · {vessel.name}
          </button>
        )}
        <p className="vessel-drag-hint" id={`${id}-drag-hint`}>
          <MoveHorizontal size={15} aria-hidden="true" />
          <span>
            轻点或拖动<span className="sr-only">，或使用方向键</span>
          </span>
        </p>
      </div>
      {onSediment && (
        <div className="sediment-switch" role="group" aria-label="凭证材质">
          <button
            aria-pressed={sediment === "crystal"}
            className={sediment === "crystal" ? "active" : ""}
            onClick={() => onSediment("crystal")}
          >
            棱镜
          </button>
          <button
            aria-pressed={sediment === "sand"}
            className={sediment === "sand" ? "active" : ""}
            onClick={() => onSediment("sand")}
          >
            流沙
          </button>
        </div>
      )}
      {onReceipt && receipts.length > 0 && (
        <div className="crystal-controls">
          <div className="crystal-description">
            <Snowflake size={14} />
            <span>
              {showAll
                ? `共 ${receipts.length} 笔取用`
                : `点击结晶查看${layers > 1 ? "大额" : ""}支出凭证`}
            </span>
          </div>
          {layers > 1 && (
            <button
              className="crystal-filter"
              onClick={() => {
                setShowAll((v) => !v);
                setLayer(0);
              }}
            >
              {showAll ? "只看大额" : `全部 ${receipts.length} 笔`}
            </button>
          )}
          {showAll && layers > 1 && (
            <div className="crystal-pagination">
              <button
                className="icon-button"
                aria-label="金额较大的结晶"
                disabled={visibleLayer === 0}
                onClick={() => setLayer(visibleLayer - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <span>
                第 {visibleLayer + 1} / {layers} 层
              </span>
              <button
                className="icon-button"
                aria-label="金额较小的结晶"
                disabled={visibleLayer + 1 >= layers}
                onClick={() => setLayer(visibleLayer + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
