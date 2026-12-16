import {
  useImperativeHandle,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import type { FluidSurface } from "../shared/fluid";
import { rippleSlots, type RipplePool } from "./ripples";
import type { VesselDefinition } from "./vessels";
import { innerWall, projectWater } from "./waterline";

export type LiquidPaint = {
  paint: (fluid: FluidSurface, pool: RipplePool) => void;
};

// Stagger a few rising pockets of air and finer points of light. Keep their
// phases stable across re-renders and let the CSS timeline run on its own.
const tracks = [-0.54, 0.17, -0.23, 0.47, -0.05, 0.69, -0.36, -0.7, 0.31];
function Bubbles({ id, vessel }: { id: string; vessel: VesselDefinition }) {
  const width = (vessel.right - vessel.left) / 2;
  return (
    <g className="liquid-air" fill="white">
      {tracks.map((x, i) => {
        const phase = ((i * 5 + 3) % tracks.length) / tracks.length;
        const duration = 7 + (i % 4) * 1.55;
        const r = [2.3, 1.1, 1.55, 0.95, 2.8, 1.3][i % 6];
        return (
          <circle
            key={i}
            className="liquid-bubble"
            cx={250 + x * width}
            cy={vessel.bottom - 4}
            r={r}
            fill={r > 2 ? `url(#${id}-bubble)` : undefined}
            style={
              {
                "--drift": `${x * -13}px`,
                "--rest": -(0.18 + phase * 0.7),
                animationDuration: `${duration}s`,
                animationDelay: `${-phase * duration}s`,
              } as CSSProperties
            }
          />
        );
      })}
    </g>
  );
}

// The wave solver updates both the far edge of the volume and the near
// edge of the surface. Only the region below the latter can contain air.
export function Liquid({
  id,
  vessel,
  ref,
  children,
}: {
  id: string;
  vessel: VesselDefinition;
  ref: Ref<LiquidPaint>;
  children: ReactNode;
}) {
  const { path, top, bottom } = vessel;
  const wall = useMemo(() => innerWall(path, top, bottom), [path, top, bottom]);
  const volume = useRef<SVGPathElement>(null),
    submerged = useRef<SVGPathElement>(null),
    surface = useRef<SVGPathElement>(null),
    lens = useRef<SVGPathElement>(null),
    front = useRef<SVGPathElement>(null),
    ripples = useRef<SVGGElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      paint(f, pool) {
        const line = projectWater(vessel, f, pool.opening, wall);
        volume.current?.setAttribute("d", line.volume);
        submerged.current?.setAttribute("d", line.submerged);
        surface.current?.setAttribute("d", line.surface);
        front.current?.setAttribute("d", line.front);
        if (!ripples.current) return;
        if (pool.opening > 0) lens.current?.setAttribute("d", line.surface);
        for (const i of rippleSlots) {
          const node = ripples.current.children[i];
          const { age, x, strength } = pool.rings[i];
          if (age === 1) {
            if (node.hasAttribute("transform")) {
              node.setAttribute("opacity", "0");
              node.removeAttribute("transform");
            }
            continue;
          }
          const rise = Math.min(1, age / 0.08);
          const opacity =
            strength *
            rise *
            rise *
            (3 - 2 * rise) *
            (1 - age * age) ** 2 *
            (0.94 - 0.58 * age);
          const radius = (f.right - f.left) * (1 - (1 - age) ** 2) * 0.49;
          node.setAttribute("opacity", String(opacity));
          node.setAttribute(
            "transform",
            `translate(${x} ${f.height(x)}) rotate(${line.angle}) scale(${radius} ${radius * 0.15})`,
          );
        }
      },
    }),
    [vessel, wall],
  );
  return (
    <>
      <defs>
        <clipPath id={id + "-cavity"}>
          <path d={path} transform={wall?.transform} />
        </clipPath>
        <clipPath id={id + "-submerged"}>
          <path ref={submerged} />
        </clipPath>
        <clipPath id={id + "-lens"}>
          <path ref={lens} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id}-cavity)`}>
        <path
          ref={volume}
          id={id + "-volume"}
          className="water"
          fill={`url(#${id}-liquid)`}
          pointerEvents="none"
        />
        {children}
        <g className="water" pointerEvents="none">
          <g clipPath={`url(#${id}-submerged)`}>
            <rect
              x={vessel.left}
              y={top}
              width={vessel.right - vessel.left}
              height={bottom - top}
              fill={`url(#${id}-wash)`}
            />
            <path
              d={path}
              transform={wall?.transform}
              fill="none"
              stroke="var(--liquid-light)"
              strokeWidth="5"
              strokeOpacity=".18"
            />
            <Bubbles id={id} vessel={vessel} />
          </g>
          <path
            id={id + "-surface"}
            ref={surface}
            fill="var(--liquid-light)"
            fillOpacity=".48"
          />
          <path
            className="wet-edge"
            ref={front}
            fill="none"
            stroke="var(--liquid-light)"
            strokeWidth="1.35"
            opacity=".65"
          />
          <g ref={ripples} clipPath={`url(#${id}-lens)`} fill="none">
            {rippleSlots.map((slot) => (
              <g key={slot} className="water-ripple" opacity="0">
                <ellipse
                  rx="1"
                  ry="1"
                  vectorEffect="non-scaling-stroke"
                  stroke="#fff"
                  strokeWidth="1.4"
                />
                <ellipse
                  rx=".91"
                  ry=".91"
                  vectorEffect="non-scaling-stroke"
                  stroke="var(--liquid-deep)"
                  strokeOpacity=".45"
                  strokeWidth="1"
                />
              </g>
            ))}
          </g>
        </g>
      </g>
    </>
  );
}
