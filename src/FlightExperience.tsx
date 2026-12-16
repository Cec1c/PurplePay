import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useFlightAudio } from "./FlightAudio";

let deckModule: ReturnType<typeof importDeck> | undefined;
let cssLoaded: Promise<unknown> | undefined;
const loadFlightCss = () => (cssLoaded ??= import("./flight.css"));
const importDeck = () =>
  Promise.all([loadFlightCss(), import("./FlightDeck")]).then(([, mod]) => mod);
const loadDeck = () => (deckModule ??= importDeck());
const FlightDeck = lazy(loadDeck);
export type FlightPhase = "idle" | "alert" | "maneuver" | "flight";

export function useFlightEgg(enabled: boolean, blocked: boolean) {
  const [phase, setPhase] = useState<FlightPhase>("idle");
  const [engaged, setEngaged] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState("");
  const music = useFlightAudio();
  const active = useRef(false),
    timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const generation = useRef(0);
  const scroll = useRef(0),
    focus = useRef<HTMLElement | null>(null);
  const reduced = useRef(false),
    hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exit = useCallback(() => {
    if (!active.current) return;
    active.current = false;
    generation.current++;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setEngaged(false);
    setPhase("idle");
    setRevealed(false);
    music.stop();
    requestAnimationFrame(() => {
      window.scrollTo({ top: scroll.current, behavior: "instant" });
      focus.current?.focus({ preventScroll: true });
    });
  }, [music.stop]);
  const start = useCallback(() => {
    if (
      !enabled ||
      blocked ||
      active.current ||
      document.querySelector("dialog[open], .checkout-content")
    )
      return;
    active.current = true;
    setEngaged(true);
    const token = ++generation.current;
    focus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    scroll.current = window.scrollY;
    reduced.current = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setError("");
    music.play();
    // Ensure flight stylesheet is applied before rendering the alert/maneuver overlay,
    // while keeping flight.css out of the initial page bundle.
    loadFlightCss()
      .then(() => {
        if (!active.current || token !== generation.current) return;
        setPhase("alert");
        return Promise.all([
          loadDeck(),
          new Promise<void>((resolve) => {
            timers.current.push(setTimeout(resolve, 850));
          }),
        ]);
      })
      .then((ready) => {
        if (!ready || !active.current || token !== generation.current) return;
        if (reduced.current) {
          setRevealed(true);
          setPhase("flight");
          return;
        }
        setPhase("maneuver");
        timers.current.push(setTimeout(() => setRevealed(true), 1370));
        timers.current.push(setTimeout(() => setPhase("flight"), 2800));
      })
      .catch(() => {
        if (token !== generation.current) return;
        exit();
        setError("彩蛋加载失败，请刷新后再试。");
      });
  }, [enabled, blocked, music.play, exit]);
  useEffect(() => {
    if (!enabled && active.current) exit();
  }, [enabled, exit]);
  useEffect(() => {
    if (!engaged) return;
    const previous = document.body.style.overflow;
    if (phase !== "idle") document.body.style.overflow = "hidden";
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        exit();
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      if (phase !== "idle") document.body.style.overflow = previous;
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  }, [engaged, phase !== "idle", exit]);
  useEffect(() => {
    if (!enabled || blocked) return;
    const pressed = new Set<string>();
    const clear = () => {
      pressed.clear();
      if (hold.current) clearTimeout(hold.current);
      hold.current = null;
    };
    const keydown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        active.current ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        target?.closest(
          "input, textarea, select, [contenteditable=true], [role=slider]",
        ) ||
        document.querySelector("dialog[open]")
      ) {
        clear();
        return;
      }
      if (!["KeyW", "KeyS", "ArrowDown"].includes(event.code)) return;
      pressed.add(event.code);
      if (pressed.size === 3) {
        event.preventDefault();
        if (!hold.current)
          hold.current = setTimeout(() => {
            clear();
            start();
          }, 800);
      }
    };
    const keyup = (event: KeyboardEvent) => {
      pressed.delete(event.code);
      if (hold.current) clearTimeout(hold.current);
      hold.current = null;
    };
    const visibility = () => {
      if (document.hidden) clear();
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clear();
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [enabled, blocked, start]);
  useEffect(
    () => () => {
      active.current = false;
      timers.current.forEach(clearTimeout);
      if (hold.current) clearTimeout(hold.current);
    },
    [],
  );
  return {
    phase,
    revealed,
    error,
    scroll: scroll.current,
    music,
    exit,
  };
}
export type FlightEgg = ReturnType<typeof useFlightEgg>;
export function FlightExperience({ egg }: { egg: FlightEgg }) {
  if (egg.phase === "idle")
    return egg.error ? (
      <div className="flight-load-error" role="status">
        {egg.error}
      </div>
    ) : null;
  return (
    <>
      {egg.phase === "alert" && (
        <div className="missile-intro" role="alert">
          <span>WARNING</span>
          <strong>MISSILE ALERT</strong>
          <i />
          <button onClick={egg.exit} aria-label="取消彩蛋">
            ESC · 取消
          </button>
        </div>
      )}
      <div
        className={`flight-layer ${egg.revealed ? "is-visible" : ""}`}
        inert={!egg.revealed}
        aria-hidden={!egg.revealed}
      >
        <Suspense
          fallback={<div className="flight-loading">FLIGHT SYSTEM ONLINE…</div>}
        >
          <FlightDeck
            active={egg.phase === "flight"}
            music={egg.music}
            onExit={egg.exit}
          />
        </Suspense>
      </div>
    </>
  );
}
