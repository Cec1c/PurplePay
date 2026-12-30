import { useEffect, useId, useRef } from "react";
import type { RefObject, CSSProperties } from "react";
import type { FluidSurface } from "../shared/fluid";
import type { VesselMotion } from "../shared/vesselMotion";
import Matter from "matter-js";
import type { Body, Engine } from "matter-js";
import type { Receipt } from "./types";
import type { VesselDefinition } from "./vessels";
import {
  crystalRadius,
  crystalVertices,
  crystalSeed,
  immerseCrystal,
  driveCrystalWorld,
  shakeCrystals,
} from "../shared/crystals";
import { money } from "./api";
import { createContainedWorld, spawnCrystal } from "./crystalWorld";
import { SandCluster, createSandBed } from "../shared/sand";

// Pick once per receipt for this page visit; shaking, SSE updates and skin
// changes do not change its identity or colour. A new visit rolls the palette.
const colorSession = crypto.randomUUID();
const sugarColors = [
  ["white", "白色", "#f5f5ff"],
  ["red", "红色", "#ff637c"],
  ["blue", "蓝色", "#66baff"],
  ["purple", "紫色", "#c88aff"],
  ["gold", "金色", "#ffd878"],
  ["clear", "无色", "#d6f6ff"],
];

export function CrystalBed({
  receipts,
  vessel,
  impulse,
  onSelect,
  fluid,
  motion,
  wakePhysics,
  wakeFluid,
  mode = "crystal",
  paused = false,
}: {
  receipts: Receipt[];
  vessel: VesselDefinition;
  impulse: number;
  onSelect: (receipt: Receipt) => void;
  fluid: RefObject<FluidSurface>;
  motion: RefObject<VesselMotion>;
  wakePhysics: RefObject<(() => void) | null>;
  wakeFluid?: (x: number, speed: number) => void;
  mode?: "crystal" | "sand";
  paused?: boolean;
}) {
  const gradient = useId().replaceAll(":", "");
  const nodes = useRef(new Map<string, SVGGElement>());
  const hits = useRef(new Map<string, SVGCircleElement>());
  const sandPaths = useRef(new Map<string, SVGPathElement>());
  const simulation = useRef<{
    engine: Engine;
    bodies: Map<string, Body>;
    wake: () => void;
  } | null>(null);
  const items = useRef(receipts);
  items.current = receipts;
  const signature = receipts.map((r) => `${r.id}:${r.amount}`).join("|");
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const wakeFluidRef = useRef(wakeFluid);
  wakeFluidRef.current = wakeFluid;

  useEffect(() => {
    const engine = createContainedWorld(vessel),
      bodies = new Map<string, Body>();
    let frame = 0,
      last = 0,
      accumulator = 0;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const wet = new Map<string, number>();
    const clusters = new Map<string, SandCluster>();
    const bed = mode === "sand" ? createSandBed(vessel) : null;
    function step() {
      if (reduced.matches) {
        engine.gravity.x = 0;
        engine.gravity.y = 0.7;
      } else driveCrystalWorld(engine, motion.current);
      for (const [id, body] of bodies) {
        const previous = wet.get(id) || 0;
        const submerged = immerseCrystal(body, fluid.current, engine.gravity);
        if (
          !reduced.matches &&
          previous === 0 &&
          submerged > 0 &&
          body.velocity.y > 0.5
        ) {
          fluid.current.disturb(
            body.position.x,
            Math.min(76, body.velocity.y * 12),
            16,
          );
          wakeFluidRef.current?.(body.position.x, body.velocity.y);
        }
        wet.set(id, submerged);
      }
      Matter.Engine.update(engine, 1000 / 60);
      bed?.step(
        { x: 0, y: 0, angle: 0 },
        motion.current,
        vessel.chamber,
        reduced.matches,
      );
      if (mode === "sand")
        for (const [id, body] of bodies) {
          let cluster = clusters.get(id);
          if (!cluster) {
            cluster = new SandCluster(
              id,
              items.current.find((r) => r.id === id)?.amount || 0,
            );
            clusters.set(id, cluster);
          }
          cluster.step(
            { ...body.position, angle: body.angle },
            motion.current,
            vessel.chamber,
            reduced.matches,
          );
        }
    }
    function paint() {
      if (bed)
        for (let shade = 0; shade < 5; shade++) {
          sandPaths.current.get(`ambient:${shade}`)?.setAttribute(
            "d",
            bed.grains
              .filter((grain) => grain.shade === shade)
              .map(
                (g) =>
                  `M${g.x.toFixed(1)} ${g.y.toFixed(1)}h${g.size.toFixed(1)}v${g.size.toFixed(1)}h-${g.size.toFixed(1)}Z`,
              )
              .join(""),
          );
        }
      for (const [id, body] of bodies) {
        const hit = hits.current.get(id);
        hit?.setAttribute("cx", String(body.position.x));
        hit?.setAttribute("cy", String(body.position.y));
        if (mode === "sand") {
          const cluster = clusters.get(id);
          if (cluster) {
            nodes.current
              .get(id)
              ?.setAttribute("data-dispersion", cluster.dispersion.toFixed(3));
            for (let shade = 0; shade < 5; shade++) {
              const path = cluster.grains
                .filter((g) => g.shade === shade)
                .map(
                  (g) =>
                    `M${g.x.toFixed(1)} ${g.y.toFixed(1)}h${g.size.toFixed(1)}v${g.size.toFixed(1)}h-${g.size.toFixed(1)}Z`,
                )
                .join("");
              sandPaths.current.get(`${id}:${shade}`)?.setAttribute("d", path);
            }
          }
          continue;
        }
        nodes.current
          .get(id)
          ?.setAttribute(
            "transform",
            `translate(${body.position.x.toFixed(2)} ${body.position.y.toFixed(2)}) rotate(${((body.angle * 180) / Math.PI).toFixed(2)})`,
          );
      }
    }
    function render(now: number) {
      frame = 0;
      if (document.hidden || pausedRef.current) {
        last = 0;
        return;
      }
      if (reduced.matches) {
        for (let i = 0; i < 720; i++) {
          step();
          if (
            !bed &&
            i % 30 === 0 &&
            [...bodies.values()].every((b) => b.isSleeping)
          )
            break;
        }
        paint();
        return;
      }
      accumulator += Math.min(last ? now - last : 1000 / 60, 50);
      last = now;
      while (accumulator >= 1000 / 60) {
        step();
        accumulator -= 1000 / 60;
      }
      paint();
      if (
        (!motion.current.held && motion.current.moving) ||
        bed?.active ||
        [...clusters.values()].some((cluster) => cluster.active) ||
        [...bodies.values()].some((b) => !b.isSleeping)
      )
        frame = requestAnimationFrame(render);
    }
    const wake = () => {
      if (!frame && !pausedRef.current && !document.hidden) {
        last = 0;
        frame = requestAnimationFrame(render);
      }
    };
    simulation.current = { engine, bodies, wake };
    wakePhysics.current = wake;
    const visible = () => {
      if (!document.hidden) wake();
    };
    document.addEventListener("visibilitychange", visible);
    reduced.addEventListener("change", wake);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", visible);
      reduced.removeEventListener("change", wake);
      Matter.Composite.clear(engine.world, false);
      Matter.Engine.clear(engine);
      simulation.current = null;
      wakePhysics.current = null;
    };
  }, [vessel.styleId, mode]);

  useEffect(() => {
    if (!paused) simulation.current?.wake();
  }, [paused]);

  useEffect(() => {
    const sim = simulation.current;
    if (!sim) return;
    for (const [id, body] of sim.bodies) {
      if (!items.current.some((r) => r.id === id)) {
        Matter.Composite.remove(sim.engine.world, body);
        sim.bodies.delete(id);
      }
    }
    items.current.forEach((receipt, i) => {
      if (sim.bodies.has(receipt.id)) return;
      const body = spawnCrystal(receipt.id, receipt.amount, vessel, i);
      sim.bodies.set(receipt.id, body);
      Matter.Composite.add(sim.engine.world, body);
    });
    sim.wake();
  }, [signature, vessel.styleId, mode]);

  useEffect(() => {
    const sim = simulation.current;
    if (
      sim &&
      impulse &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      shakeCrystals(sim.engine, 0.64);
      sim.wake();
    }
  }, [impulse]);

  return (
    <g
      className={`crystal-bed ${mode === "sand" ? "sand-bed" : "glass-bed"}`}
      aria-label={mode === "sand" ? "池底凭证流沙" : "池底透明凭证"}
    >
      <defs>
        <linearGradient id={`${gradient}-gem`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff" stopOpacity=".55" />
          <stop
            offset=".22"
            stopColor="var(--liquid-light)"
            stopOpacity=".12"
          />
          <stop offset=".48" stopColor="#fff" stopOpacity=".02" />
          <stop offset=".76" stopColor="var(--liquid)" stopOpacity=".22" />
          <stop offset="1" stopColor="#fff" stopOpacity=".6" />
        </linearGradient>
        <linearGradient id={`${gradient}-facet`} x1="0" y1="1" x2="1" y2="0">
          <stop
            stopColor="hsl(calc(var(--spectrum-hue) + 75) 90% 78%)"
            stopOpacity=".7"
          />
          <stop offset=".45" stopColor="var(--liquid-light)" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity=".85" />
        </linearGradient>
      </defs>
      {mode === "sand" && (
        <g className="ambient-sand" pointerEvents="none" aria-hidden="true">
          {Array.from({ length: 5 }, (_, shade) => (
            <path
              key={shade}
              ref={(node) => {
                if (node) sandPaths.current.set(`ambient:${shade}`, node);
                else sandPaths.current.delete(`ambient:${shade}`);
              }}
              fill={`hsl(calc(var(--spectrum-hue) + ${shade * 20}) 55% ${40 + shade * 12}%)`}
            />
          ))}
        </g>
      )}
      {/* All enlarged touch targets sit behind all visible crystals. A small
          receipt must never steal a click on a larger neighbouring gem. */}
      <g aria-hidden="true">
        {receipts.map((receipt) => (
          <circle
            key={receipt.id}
            ref={(node) => {
              if (node) hits.current.set(receipt.id, node);
              else hits.current.delete(receipt.id);
            }}
            r={26}
            fill="transparent"
            onClick={() => onSelect(receipt)}
          />
        ))}
      </g>
      {receipts.map((receipt) => {
        const r = crystalRadius(receipt.amount);
        const vertices = crystalVertices(receipt.id, receipt.amount);
        const color =
          sugarColors[
            Math.floor(
              crystalSeed(`${colorSession}:${receipt.id}`) * sugarColors.length,
            )
          ];
        const a = (r * Math.sqrt(3)) / 2;
        return (
          <g
            key={receipt.id}
            ref={(node) => {
              if (node) nodes.current.set(receipt.id, node);
              else nodes.current.delete(receipt.id);
            }}
            className="pool-crystal"
            role="button"
            tabIndex={0}
            data-receipt-id={receipt.id}
            data-color={color[0]}
            style={
              {
                "--crystal-color": color[2],
              } as CSSProperties
            }
            aria-label={`取用凭证：${receipt.title}，¥${money(receipt.amount)}，查看详情`}
            onClick={() => onSelect(receipt)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(receipt);
              }
            }}
          >
            <title>
              {receipt.title} · ¥{money(receipt.amount)}
            </title>
            {mode === "sand" ? (
              Array.from({ length: 5 }, (_, shade) => (
                <path
                  key={shade}
                  ref={(node) => {
                    if (node)
                      sandPaths.current.set(`${receipt.id}:${shade}`, node);
                    else sandPaths.current.delete(`${receipt.id}:${shade}`);
                  }}
                  fill={`hsl(calc(var(--spectrum-hue) + ${crystalSeed(receipt.id) * 150 + 80 + shade * 12}) ${65 + shade * 5}% ${30 + shade * 15}%)`}
                  className="sand-grains"
                />
              ))
            ) : (
              <>
                <circle
                  className="crystal-hit"
                  r={Math.max(r, 26)}
                  pointerEvents="none"
                />
                <polygon
                  className="crystal-outline"
                  points={vertices.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill={`url(#${gradient}-gem)`}
                />
                <path
                  className="sugar-face sugar-top"
                  d={`M0 ${-r}L${a} ${-r / 2}L0 0L${-a} ${-r / 2}Z`}
                />
                <path
                  className="sugar-face sugar-left"
                  d={`M${-a} ${-r / 2}L0 0V${r}L${-a} ${r / 2}Z`}
                />
                <path
                  className="sugar-face sugar-right"
                  d={`M0 0L${a} ${-r / 2}V${r / 2}L0 ${r}Z`}
                />
                <path
                  className="sugar-inner"
                  d={`M0 ${-r * 0.75}L${a * 0.74} ${-r * 0.36}V${r * 0.35}L0 ${r * 0.75}L${-a * 0.74} ${r * 0.36}V${-r * 0.35}ZM0 ${-r * 0.75}V0L${a * 0.74} ${r * 0.35}M0 0L${-a * 0.74} ${r * 0.36}`}
                />
                <path
                  className="sugar-edge"
                  d={`M0 ${-r}L${-a} ${-r / 2}L0 0L${a} ${-r / 2}M0 0V${r}`}
                  stroke={`url(#${gradient}-facet)`}
                />
                <path
                  className="sugar-gloss"
                  d={`M${-a * 0.8} ${-r * 0.45}L${-a * 0.15} ${-r * 0.77}M${a * 0.84} ${-r * 0.34}V${r * 0.16}`}
                />
              </>
            )}
          </g>
        );
      })}
    </g>
  );
}
