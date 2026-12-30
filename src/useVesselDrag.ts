import { useEffect, useRef } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, RefObject } from "react";
import type { VesselMotion } from "../shared/vesselMotion";

export function useVesselDrag(
  motion: RefObject<VesselMotion>,
  wake: () => void,
  travel: number,
  onDragVelocity?: (dragSpeedX: number) => void,
) {
  const svg = useRef<SVGSVGElement>(null);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    scale: number;
    baseX: number;
    baseY: number;
    touch: boolean;
    moved: boolean;
    lastX: number;
    lastTime: number;
  } | null>(null);
  const suppressClickUntil = useRef(0);

  function finish() {
    const active = gesture.current;
    gesture.current = null;
    if (active?.moved) suppressClickUntil.current = performance.now() + 500;
    motion.current.release();
    svg.current?.removeAttribute("data-dragging");
    if (active && svg.current?.hasPointerCapture(active.id))
      svg.current.releasePointerCapture(active.id);
    wake();
  }
  useEffect(() => {
    const cancel = () => finish();
    const hidden = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
      document.removeEventListener("visibilitychange", hidden);
      gesture.current = null;
      motion.current.reset();
    };
  }, []);

  return {
    svg,
    onPointerDown(event: PointerEvent<SVGSVGElement>) {
      if (!event.isPrimary) {
        finish();
        return;
      }
      if (
        event.button !== 0 ||
        !(event.target as Element).closest(".vessel-body")
      )
        return;
      suppressClickUntil.current = 0;
      const box = event.currentTarget.getBoundingClientRect();
      const scale = 500 / box.width;
      if (
        !Number.isFinite(scale) ||
        scale <= 0 ||
        !Number.isFinite(event.clientX) ||
        !Number.isFinite(event.clientY)
      )
        return;
      gesture.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scale,
        baseX: motion.current.x,
        baseY: motion.current.y,
        touch: event.pointerType === "touch",
        moved: false,
        lastX: event.clientX,
        lastTime: event.timeStamp,
      };
    },
    onPointerMove(event: PointerEvent<SVGSVGElement>) {
      const active = gesture.current;
      if (!active || active.id !== event.pointerId) return;
      const dx = event.clientX - active.x,
        dy = event.clientY - active.y;
      const x = active.baseX + dx * active.scale,
        y = active.baseY + dy * active.scale;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (!active.moved) {
        if (Math.hypot(dx, dy) < 7) return;
        if (active.touch && Math.abs(dy) > Math.abs(dx) * 1.15) {
          finish();
          return;
        }
        if (active.touch && Math.abs(dx) < Math.abs(dy) * 1.15) return;
        active.moved = true;
        event.currentTarget
          .querySelector<SVGGElement>(".vessel-body")
          ?.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(active.id);
        event.currentTarget.setAttribute("data-dragging", "true");
      }
      event.preventDefault();
      const elapsed = Math.max(8, event.timeStamp - active.lastTime);
      const speed =
        ((event.clientX - active.lastX) * active.scale * 16.67) / elapsed;
      active.lastX = event.clientX;
      active.lastTime = event.timeStamp;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        onDragVelocity?.(speed);
      motion.current.drag(x, y, travel);
      wake();
    },
    onPointerUp(event: PointerEvent<SVGSVGElement>) {
      if (gesture.current?.id === event.pointerId) finish();
    },
    onPointerCancel(event: PointerEvent<SVGSVGElement>) {
      if (gesture.current?.id === event.pointerId) finish();
    },
    onLostPointerCapture(event: PointerEvent<SVGSVGElement>) {
      // Touch starts with implicit capture on a child path/crystal. Transferring
      // it to the SVG must not treat the child's bubbling loss as cancellation.
      if (
        event.target === event.currentTarget &&
        gesture.current?.id === event.pointerId
      )
        finish();
    },
    onClickCapture(event: MouseEvent<SVGSVGElement>) {
      if (
        performance.now() < suppressClickUntil.current &&
        event.detail !== 0
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onKeyDown(event: KeyboardEvent<SVGGElement>) {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Escape" || event.key === "Home") {
        event.preventDefault();
        finish();
        motion.current.reset();
        wake();
      } else if (
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      ) {
        event.preventDefault();
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
          motion.current.nudge(
            event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0,
            event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0,
          );
        wake();
      }
    },
  };
}
