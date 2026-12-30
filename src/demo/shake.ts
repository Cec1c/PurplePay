import type { EndohFluid } from "../../shared/endohFluid.ts";
import type { VesselMotion } from "../../shared/vesselMotion.ts";

// Three lateral strokes. A second impulse follows each turn as the crest
// reaches the wall. Use simulation time so slow motion keeps the same rhythm.
export function createShake() {
  let elapsed = 0;
  let pulse = 0;
  return (
    dt: number,
    timeScale: number,
    motion: VesselMotion,
    fluid: EndohFluid | null,
  ) => {
    elapsed += (dt * timeScale) / 45;
    while (pulse < 6) {
      const stroke = Math.floor(pulse / 2);
      const follow = pulse % 2;
      const at = stroke * 0.5 + follow * (5 / 60);
      if (elapsed + 1e-8 < at) break;
      const direction = stroke % 2 ? -1 : 1;
      if (!follow) motion.nudge(-direction * 4, 0);
      fluid?.applySloshWhip(direction);
      pulse++;
    }
    return pulse < 6;
  };
}
