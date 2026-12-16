import { useCallback, useEffect, useRef, useState } from "react";
import {
  Crosshair,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from "lucide-react";
import { FlightSimulation } from "../shared/flight";
import { drawAircraft } from "./flightAircraft";
import type { FlightAudio } from "./FlightAudio";
import { flightPlaylist } from "./flightPlaylist";

const HUD = "#a3ff9c";
function makeClouds() {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 600;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 60; i++) {
    const x = ((i * 179.3) % 1380) - 90,
      y = 140 + Math.sin(i * 2.7) * 170 + (i % 4) * 35,
      r = 60 + (i % 5) * 24;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, i % 3 ? "#d8d9cb38" : "#fcf1cf4a");
    gradient.addColorStop(0.5, "#c8d0c321");
    gradient.addColorStop(1, "#d8d9cb00");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Feather all sprite edges before reusing it; otherwise the cloud sheet
  // reads as a rectangular plane when the camera banks.
  ctx.globalCompositeOperation = "destination-in";
  const horizontal = ctx.createLinearGradient(0, 0, canvas.width, 0);
  horizontal.addColorStop(0, "transparent");
  horizontal.addColorStop(0.18, "#fff");
  horizontal.addColorStop(0.82, "#fff");
  horizontal.addColorStop(1, "transparent");
  ctx.fillStyle = horizontal;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const vertical = ctx.createLinearGradient(0, 0, 0, canvas.height);
  vertical.addColorStop(0, "transparent");
  vertical.addColorStop(0.24, "#fff");
  vertical.addColorStop(0.76, "#fff");
  vertical.addColorStop(1, "transparent");
  ctx.fillStyle = vertical;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";
  return canvas;
}
function polygon(
  ctx: CanvasRenderingContext2D,
  points: number[][],
  fill: string | CanvasGradient,
  stroke?: string,
) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}
function drawWorld(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  sim: FlightSimulation,
  clouds: HTMLCanvasElement,
  reduced: boolean,
) {
  ctx.clearRect(0, 0, w, h);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#172b38");
  sky.addColorStop(0.53, "#7e9891");
  sky.addColorStop(1, "#20373b");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h * 0.48);
  ctx.rotate(reduced ? 0 : sim.bank * 0.34);
  ctx.translate(-w / 2, -h * 0.48 - sim.pitch * h * 0.2);
  const sun = ctx.createRadialGradient(
    w * 0.65,
    h * 0.18,
    0,
    w * 0.65,
    h * 0.18,
    w * 0.7,
  );
  sun.addColorStop(0, "#e2d7ac47");
  sun.addColorStop(1, "#e2d7ac00");
  ctx.fillStyle = sun;
  ctx.fillRect(-w, -h, w * 3, h * 3);
  for (let layer = 0; layer < 4; layer++) {
    ctx.beginPath();
    ctx.moveTo(-w, h * 2);
    for (let i = -10; i <= 50; i++) {
      const x = (i * w) / 30,
        offset = sim.heading * 0.9 + (reduced ? 0 : sim.time * 0.002);
      const mountain =
        Math.sin(i * 0.43 + layer + offset) * 0.07 +
        Math.sin(i * 1.11 + layer * 2) * 0.025;
      ctx.lineTo(x, h * (0.58 + layer * 0.09 + mountain));
    }
    ctx.lineTo(w * 2, h * 2);
    ctx.closePath();
    ctx.fillStyle = ["#657e7775", "#43686375", "#375856a0", "#233e42cc"][layer];
    ctx.fill();
  }
  const drift = reduced ? 0 : (sim.time * 7) % 500;
  ctx.globalAlpha = 0.95;
  ctx.drawImage(
    clouds,
    -w * 0.35 - drift - sim.heading * w * 0.12,
    -h * 0.12,
    w * 1.5,
    h * 0.8,
  );
  ctx.globalAlpha = 0.5;
  ctx.drawImage(clouds, w * 0.25 + drift * 0.4, h * 0.3, w * 1.2, h * 0.8);
  ctx.globalAlpha = 1;
  ctx.restore();
  // Target boxes are tied to the simulation; a completed lock enables a hit.
  ctx.save();
  ctx.font = `${Math.max(11, Math.min(14, w / 85))}px Consolas, monospace`;
  ctx.shadowColor = HUD;
  ctx.shadowBlur = 5;
  for (const target of sim.targets) {
    if (!target.alive) continue;
    const p = sim.project(target),
      x = w / 2 + p.x * w * 0.38,
      y = h * 0.42 + p.y * h * 0.48;
    if (x < 30 || x > w - 30 || y < 75 || y > h - 100) continue;
    const locked = sim.lockId === target.id && sim.lock >= 1;
    ctx.strokeStyle = locked ? "#ffad84" : HUD;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1;
    const r = locked ? 23 : 17;
    ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    if (sim.lockId === target.id) {
      ctx.beginPath();
      ctx.arc(x, y, 29, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * sim.lock);
      ctx.stroke();
    }
    ctx.fillText(locked ? "LOCKED" : "TGT", x + r + 7, y - 5);
    ctx.fillText(
      `DRONE ${String(target.id).padStart(2, "0")}`,
      x + r + 7,
      y + 11,
    );
    ctx.fillRect(x - 17, y + r + 7, (34 * target.hp) / 100, 2);
    ctx.shadowBlur = 0;
    polygon(
      ctx,
      [
        [x, y - 5],
        [x - 10, y + 5],
        [x, y + 2],
        [x + 10, y + 5],
      ],
      "#152c34",
    );
    ctx.shadowBlur = 5;
  }
  for (const m of sim.missiles) {
    const t = Math.min(1, m.life / 0.72),
      eased = 1 - (1 - t) ** 2;
    const x = w / 2 + (m.x + (m.tx - m.x) * eased) * w * 0.38,
      y = h * 0.42 + (m.y + (m.ty - m.y) * eased) * h * 0.48;
    ctx.strokeStyle = "#e6ffe4bb";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (m.x - m.tx) * 32, y + 28 * (1 - t));
    ctx.stroke();
    ctx.fillStyle = "#f8ffcc";
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const bullet of sim.bullets) {
    const t = Math.min(1, bullet.life / 0.24);
    const endX = (bullet.heading - sim.heading) * w * 0.38;
    const endY = (bullet.pitch - sim.pitch) * h * 0.48;
    const x = w / 2 + endX * t + Math.sin(bullet.heading * 200) * 12 * (1 - t);
    const y = h * (0.7 - 0.28 * t) + endY * t;
    ctx.globalAlpha = Math.max(0, 1 - bullet.life / 0.3);
    ctx.strokeStyle = "#fff3aa";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + 12 + (1 - t) * 20);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  for (const f of sim.flashes) {
    const x = w / 2 + f.x * w * 0.38,
      y = h * 0.42 + f.y * h * 0.48;
    ctx.globalAlpha = 1 - f.life / 0.8;
    ctx.strokeStyle = "#ffe6a4";
    ctx.beginPath();
    ctx.arc(x, y, 10 + f.life * 46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#fff0b8";
    ctx.fillText("HIT +100", x + 25, y - 25);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  drawAircraft(ctx, w, h, sim.bank, sim.time, reduced);
  // Virtual mouse aim stays visible while the system cursor is captured.
  // It leads the nose during a turn and converges to the flight-path marker.
  const aimX = w / 2 + (sim.aimHeading - sim.heading) * w * 0.38;
  const aimY = h * 0.42 + (sim.aimPitch - sim.pitch) * h * 0.48;
  const aimDistance = Math.hypot(aimX - w / 2, aimY - h * 0.42);
  if (aimDistance > 3) {
    ctx.save();
    ctx.strokeStyle = "#deffe3b0";
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 6]);
    ctx.beginPath();
    ctx.moveTo(w / 2, h * 0.42);
    ctx.lineTo(aimX, aimY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(aimX, aimY, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#e4ffe7";
    ctx.fillRect(aimX - 1, aimY - 1, 2, 2);
    ctx.restore();
  }
  // Radar shares the same targets and heading as the main view.
  const size = Math.min(165, w * 0.25, h * 0.23),
    left = w < 600 ? 18 : 36,
    bottom = h - (w < 600 ? 116 : 38);
  ctx.save();
  ctx.translate(left, bottom - size);
  ctx.fillStyle = "#061c146e";
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = "#a1fa9988";
  ctx.lineWidth = 1;
  ctx.shadowColor = HUD;
  ctx.shadowBlur = 4;
  ctx.strokeRect(0, 0, size, size);
  const mid = size / 2;
  for (const r of [size * 0.22, size * 0.43]) {
    ctx.beginPath();
    ctx.arc(mid, mid, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(mid, 0);
  ctx.lineTo(mid, size);
  ctx.moveTo(0, mid);
  ctx.lineTo(size, mid);
  ctx.moveTo(mid, mid);
  ctx.lineTo(0, 0);
  ctx.moveTo(mid, mid);
  ctx.lineTo(size, 0);
  ctx.stroke();
  const angle = reduced ? 1 : sim.time * 0.65;
  ctx.beginPath();
  ctx.moveTo(mid, mid);
  ctx.lineTo(mid + Math.cos(angle) * mid, mid + Math.sin(angle) * mid);
  ctx.stroke();
  polygon(
    ctx,
    [
      [mid, mid - 5],
      [mid - 4, mid + 5],
      [mid, mid + 2],
      [mid + 4, mid + 5],
    ],
    HUD,
  );
  for (const t of sim.targets) {
    if (!t.alive) continue;
    const x = mid + (t.x - sim.heading) * size * 0.27,
      y = mid - 30 + t.y * size * 0.3;
    ctx.fillStyle = t.id === sim.lockId ? "#ffb388" : HUD;
    ctx.fillRect(
      Math.max(5, Math.min(size - 8, x)),
      Math.max(5, Math.min(size - 8, y)),
      4,
      4,
    );
  }
  ctx.restore();
  const vignette = ctx.createRadialGradient(
    w / 2,
    h * 0.43,
    h * 0.18,
    w / 2,
    h / 2,
    w * 0.7,
  );
  vignette.addColorStop(0, "#07141f00");
  vignette.addColorStop(1, "#07141f80");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}

export default function FlightDeck({
  active,
  music,
  onExit,
}: {
  active: boolean;
  music: FlightAudio;
  onExit: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    sim = useRef(new FlightSimulation());
  const input = useRef({ x: 0, y: 0, keys: new Set<string>() });
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [locked, setLocked] = useState(false);
  const [lockHint, setLockHint] = useState("");
  const [lockError, setLockError] = useState("");
  const [telemetry, setTelemetry] = useState({
    speed: 890,
    altitude: 4150,
    score: 0,
    time: 0,
    lock: 0,
    hits: 0,
    shots: 0,
    heading: 0,
    gunAmmo: 300,
    gunReload: 0,
  });
  const [musicOpen, setMusicOpen] = useState(false),
    [paused, setPaused] = useState(false);
  const [renderError, setRenderError] = useState(false);
  const running = active && !paused;
  const captureMouse = useCallback(() => {
    const element = canvas.current;
    if (!element || !active || paused || musicOpen) return;
    if (!element.requestPointerLock) {
      setLockHint("可使用方向键或触屏拖动驾驶。");
      return;
    }
    element.focus({ preventScroll: true });
    setLockError("");
    try {
      const result = element.requestPointerLock();
      if (result)
        void result.catch((error: Error) => {
          setLockError(`${error.name}: ${error.message}`);
          setLockHint("点击画面绑定鼠标 · Alt 释放 / 绑定");
        });
    } catch {
      setLockHint("点击画面绑定鼠标 · Alt 释放 / 绑定");
    }
  }, [active, paused, musicOpen]);
  useEffect(() => {
    const element = canvas.current;
    const changed = () => {
      const captured = document.pointerLockElement === canvas.current;
      setLocked(captured);
      input.current.keys.clear();
      sim.current.gunFiring = false;
      setLockHint(captured ? "" : "点击画面绑定鼠标 · Alt 释放 / 绑定");
    };
    const failed = () => setLockHint("点击画面绑定鼠标 · Alt 释放 / 绑定");
    document.addEventListener("pointerlockchange", changed);
    document.addEventListener("pointerlockerror", failed);
    return () => {
      document.removeEventListener("pointerlockchange", changed);
      document.removeEventListener("pointerlockerror", failed);
      if (document.pointerLockElement === element) document.exitPointerLock();
    };
  }, []);
  useEffect(() => {
    if (active) canvas.current?.focus({ preventScroll: true });
    if (active && matchMedia("(pointer:fine)").matches) captureMouse();
  }, [active]);
  useEffect(() => {
    if (paused || musicOpen) {
      if (document.pointerLockElement === canvas.current)
        document.exitPointerLock();
    }
  }, [paused, musicOpen]);
  useEffect(() => {
    if (!running) return;
    const relative = (event: MouseEvent) => {
      if (document.pointerLockElement === canvas.current)
        sim.current.look(event.movementX, event.movementY);
    };
    document.addEventListener("mousemove", relative);
    return () => document.removeEventListener("mousemove", relative);
  }, [running]);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const ctx = element.getContext("2d", { alpha: false });
    if (!ctx) {
      setRenderError(true);
      return;
    }
    const clouds = makeClouds(),
      reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0,
      last = 0,
      painted = 0,
      reported = 0,
      w = 0,
      h = 0;
    const resize = () => {
      const rect = element.getBoundingClientRect();
      w = rect.width;
      h = rect.height;
      const ratio = Math.min(
        devicePixelRatio || 1,
        1.5,
        1600 / Math.max(1, w),
        1000 / Math.max(1, h),
      );
      element.width = Math.max(1, Math.round(w * ratio));
      element.height = Math.max(1, Math.round(h * ratio));
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawWorld(ctx, w, h, sim.current, clouds, reduced.matches);
    };
    const loop = (now: number) => {
      frame = 0;
      if (document.hidden || !running) return;
      if (now - painted >= 32) {
        const keys = input.current.keys,
          x =
            keys.has("ArrowLeft") || keys.has("KeyA")
              ? -1
              : keys.has("ArrowRight") || keys.has("KeyD")
                ? 1
                : input.current.x;
        const y =
          keys.has("ArrowUp") || keys.has("KeyW")
            ? -1
            : keys.has("ArrowDown") || keys.has("KeyS")
              ? 1
              : input.current.y;
        sim.current.step(last ? (now - last) / 1000 : 1 / 30, x, y);
        last = now;
        painted = now;
        drawWorld(ctx, w, h, sim.current, clouds, reduced.matches);
        if (now - reported > 160) {
          const s = sim.current;
          setTelemetry({
            speed: s.speed,
            altitude: s.altitude,
            score: s.score,
            time: s.time,
            lock: s.lock,
            hits: s.hits,
            shots: s.shots,
            heading: s.heading,
            gunAmmo: s.gunAmmo,
            gunReload: s.gunReload,
          });
          reported = now;
        }
      }
      frame = requestAnimationFrame(loop);
    };
    const visible = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      input.current.keys.clear();
      sim.current.gunFiring = false;
      input.current.x = input.current.y = 0;
      if (!document.hidden && running) frame = requestAnimationFrame(loop);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    if (running) frame = requestAnimationFrame(loop);
    document.addEventListener("visibilitychange", visible);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [running]);
  useEffect(() => {
    if (!running) return;
    const down = (event: KeyboardEvent) => {
      if (event.key === "Alt" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (!event.repeat) {
          if (document.pointerLockElement === canvas.current)
            document.exitPointerLock();
          else captureMouse();
        }
        return;
      }
      if ((event.target as Element)?.closest?.("button,input,select,textarea"))
        return;
      if (event.code === "KeyQ" && !event.repeat) {
        event.preventDefault();
        sim.current.switchTarget();
      }
      if (event.code === "KeyC") {
        event.preventDefault();
        sim.current.gunFiring = true;
      }
      if (
        [
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "KeyW",
          "KeyA",
          "KeyS",
          "KeyD",
          "Space",
        ].includes(event.code)
      ) {
        event.preventDefault();
        input.current.keys.add(event.code);
        if (event.code === "Space" && !event.repeat) sim.current.fire();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === "Alt") event.preventDefault();
      if (event.code === "KeyC") sim.current.gunFiring = false;
      input.current.keys.delete(event.code);
    };
    const blur = () => {
      sim.current.gunFiring = false;
      input.current.keys.clear();
      input.current.x = input.current.y = 0;
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    const releaseGun = (event: PointerEvent) => {
      if (event.button === 2 || event.pointerType !== "mouse")
        sim.current.gunFiring = false;
    };
    window.addEventListener("pointerup", releaseGun);
    window.addEventListener("pointercancel", blur);
    return () => {
      blur();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("pointerup", releaseGun);
      window.removeEventListener("pointercancel", blur);
    };
  }, [running, captureMouse]);
  const minutes = String(Math.floor(telemetry.time / 60)).padStart(2, "0"),
    seconds = String(Math.floor(telemetry.time % 60)).padStart(2, "0");
  return (
    <section
      className={`flight-deck ${locked ? "mouse-captured" : ""}`}
      aria-label="飞行彩蛋"
      data-lock-error={lockError || undefined}
    >
      <canvas
        ref={canvas}
        className="flight-canvas"
        onContextMenu={(e) => e.preventDefault()}
        tabIndex={0}
        aria-label="飞行区域：鼠标或方向键驾驶，点击或空格发射，Alt 切换鼠标绑定，Esc 退出"
        onPointerMove={(e) => {
          if (!running || e.pointerType === "mouse" || !touch.current) return;
          sim.current.look(
            e.clientX - touch.current.x,
            e.clientY - touch.current.y,
          );
          touch.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerDown={(e) => {
          if (!running) return;
          e.currentTarget.focus();
          if (e.pointerType !== "mouse") {
            touch.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          } else if (document.pointerLockElement === e.currentTarget) {
            if (e.button === 0) sim.current.fire();
            if (e.button === 2) sim.current.gunFiring = true;
          } else captureMouse();
        }}
        onPointerUp={() => {
          touch.current = null;
        }}
        onPointerCancel={() => {
          touch.current = null;
        }}
      />
      <div className="flight-grain" aria-hidden="true" />
      <div className="hud-top-left">
        <span className="hud-kicker">PURPLE SQUADRON / FREE FLIGHT</span>
        <span>
          TIME{" "}
          <b>
            {minutes}:{seconds}
          </b>
        </span>
        <span>
          SCORE <b>{String(telemetry.score).padStart(5, "0")}</b>
        </span>
        <span className="hud-mission">
          TARGET <b>UNMANNED DRONE</b>
        </span>
      </div>
      <div className="hud-heading" aria-hidden="true">
        <span>285</span>
        <span>300</span>
        <b>
          {String(
            Math.round((315 + telemetry.heading * 45 + 360) % 360),
          ).padStart(3, "0")}
        </b>
        <span>330</span>
        <span>345</span>
        <i />
      </div>
      <div className="flight-toolbar">
        <button
          aria-label={paused ? "继续飞行" : "暂停飞行"}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play size={17} /> : <Pause size={17} />}
        </button>
        <button
          aria-label="音乐盒"
          aria-expanded={musicOpen}
          className={musicOpen ? "selected" : ""}
          onClick={() => setMusicOpen(!musicOpen)}
        >
          <Music2 size={17} />
        </button>
        <button
          className="flight-exit"
          aria-label="返回资金池"
          onClick={onExit}
        >
          <X size={17} />
          <span>返回资金池</span>
        </button>
      </div>
      <div className="hud-speed">
        <span>SPD</span>
        <strong>{Math.round(telemetry.speed)}</strong>
        <small>KM/H</small>
      </div>
      <div className="hud-alt">
        <span>ALT</span>
        <strong>{Math.round(telemetry.altitude)}</strong>
        <small>M</small>
      </div>
      <div className="hud-reticle" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <b />
      </div>
      <div className="hud-lock" role="status">
        {telemetry.lock >= 1
          ? "LOCK ON · FIRE"
          : telemetry.lock > 0
            ? "ACQUIRING"
            : "SEARCHING"}
      </div>
      <div className="hud-weapons">
        <span>
          GUN{" "}
          <b>
            {telemetry.gunReload > 0
              ? `${telemetry.gunReload.toFixed(1)}s`
              : telemetry.gunAmmo}
          </b>
        </span>
        {telemetry.gunReload > 0 && (
          <span className="hud-training">RELOADING</span>
        )}
        <span>
          MSL <b>∞</b>
        </span>
        <span>
          HIT <b>{String(telemetry.hits).padStart(2, "0")}</b>
        </span>
        <span>
          SHOT <b>{String(telemetry.shots).padStart(2, "0")}</b>
        </span>
        <span>
          DMG <b>0%</b>
        </span>
        <span className="hud-training">TRAINING MODE</span>
      </div>
      <div className="flight-bottom">
        <span className="flight-mouse-hint">
          {locked
            ? "左键导弹 · 按住右键机炮 · Q 切换目标 · Alt 释放"
            : lockHint || "鼠标 / 方向键驾驶 · Alt 绑定鼠标"}
        </span>
        <span className="flight-touch-hint">拖动驾驶 · 长按机炮连射</span>
        <div className="flight-fire-actions">
          <button disabled={!running} onClick={() => sim.current.fire()}>
            <Crosshair size={17} />
            导弹<span>SPACE</span>
          </button>
          <button
            disabled={!running}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              sim.current.gunFiring = true;
            }}
            onPointerUp={() => {
              sim.current.gunFiring = false;
            }}
            onPointerCancel={() => {
              sim.current.gunFiring = false;
            }}
            onKeyDown={(e) => {
              if (e.code === "Space" || e.code === "Enter") {
                e.preventDefault();
                sim.current.gunFiring = true;
              }
            }}
            onKeyUp={() => {
              sim.current.gunFiring = false;
            }}
            onBlur={() => {
              sim.current.gunFiring = false;
            }}
          >
            机炮<span>HOLD / C</span>
          </button>
          <button
            disabled={!running}
            onClick={() => sim.current.switchTarget()}
          >
            切换<span>Q</span>
          </button>
        </div>
        <small>ESC · 返回</small>
      </div>
      {paused && (
        <div className="flight-pause-label">
          PAUSED<button onClick={() => setPaused(false)}>继续飞行</button>
        </div>
      )}
      {renderError && (
        <div className="flight-pause-label">
          当前浏览器无法绘制场景<button onClick={onExit}>返回资金池</button>
        </div>
      )}
      {musicOpen && (
        <div className="flight-music-box" role="region" aria-label="音乐盒歌单">
          <header>
            <span>NOW PLAYING</span>
            <button aria-label="收起音乐盒" onClick={() => setMusicOpen(false)}>
              <X size={15} />
            </button>
          </header>
          <strong>{flightPlaylist[music.track].title}</strong>
          <small>
            {flightPlaylist[music.track].artist || "PurplePay Radio"}
          </small>
          <div className="flight-music-controls">
            <button
              aria-label="上一首"
              onClick={() => music.play(music.track - 1)}
            >
              <SkipBack size={18} />
            </button>
            <button
              className="music-play"
              aria-label={music.playing ? "暂停音乐" : "播放音乐"}
              onClick={music.toggle}
            >
              {music.playing ? <Pause size={21} /> : <Play size={21} />}
            </button>
            <button
              aria-label="下一首"
              onClick={() => music.play(music.track + 1)}
            >
              <SkipForward size={18} />
            </button>
          </div>
          <label className="flight-volume">
            <Volume2 size={16} />
            <input
              aria-label="音乐音量"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={music.level}
              onChange={(e) => music.setVolume(+e.target.value)}
            />
            <span>{Math.round(music.level * 100)}%</span>
          </label>
          <ol>
            {flightPlaylist.map((track, i) => (
              <li key={track.src}>
                <button
                  aria-current={music.track === i ? "true" : undefined}
                  onClick={() => music.play(i)}
                >
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  {track.title}
                </button>
              </li>
            ))}
          </ol>
          {music.error && <p role="status">{music.error}</p>}
        </div>
      )}
      {!musicOpen && (
        <button
          className="flight-track-peek"
          onClick={() => setMusicOpen(true)}
        >
          <Music2 size={13} />
          {music.playing ? flightPlaylist[music.track].title : "音乐盒"}
        </button>
      )}
    </section>
  );
}
