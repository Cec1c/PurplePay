import type { FluidSurface } from "../shared/fluid";

export const rippleSlots = [0, 1, 2, 3] as const;
const maxKick = 160;

// One fixed set of rings per vessel. Age is normalized to the lifetime
// of a crest. A slot at age 1 is invisible and safe to reuse.
export class RipplePool {
  readonly rings = rippleSlots.map(() => ({
    x: 250,
    age: 1,
    strength: 0,
  }));
  opening = 0;
  private budget = maxKick;

  reset() {
    for (const ring of this.rings) {
      ring.age = 1;
      ring.strength = 0;
    }
    this.opening = 0;
    this.budget = maxKick;
  }

  strike(fluid: FluidSurface, x: number, velocity: number) {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(velocity) ||
      velocity <= 0 ||
      !Number.isFinite(fluid.left) ||
      !Number.isFinite(fluid.right) ||
      fluid.right <= fluid.left
    )
      return;
    const point = Math.max(fluid.left, Math.min(fluid.right, x));
    let pressure = 0;
    for (const ring of this.rings) pressure += (1 - ring.age) ** 2;
    const gain = 1 / (1 + pressure * 0.38);
    const ring = this.rings.find((r) => r.age === 1);
    if (ring) {
      ring.x = point;
      ring.age = 0;
      ring.strength = Math.min(1, velocity / 92) * (0.6 + 0.4 * gain);
    }

    // When all crests are visible the water still responds. Never steal
    // a live ring or queue a delayed splash. Cap the accumulated kick, too.
    const kick = Math.min(this.budget, velocity * gain);
    if (kick <= 0) return;
    this.budget -= kick;
    fluid.disturb(point, kick, Math.min(23, (fluid.right - fluid.left) * 0.13));
    const v = fluid.velocities;
    for (let i = 0; i < v.length; i++)
      v[i] = Math.max(-maxKick, Math.min(maxKick, v[i]));
  }

  step(dt: number, enabled: boolean) {
    if (!enabled || !Number.isFinite(dt) || dt < 0) {
      this.reset();
      return false;
    }
    // Rate-limit by simulated time, independent of pointer / frame rate.
    this.budget = Math.min(maxKick, this.budget + dt * maxKick * 2);
    let active = false;
    let closed = 1;
    for (const ring of this.rings) {
      if (ring.age === 1) continue;
      ring.age = Math.min(1, ring.age + dt * 1.1);
      if (ring.age === 1) {
        ring.strength = 0;
        continue;
      }
      active = true;
      // Each wave opens only a fraction of the remaining depth. A new
      // wave starts at zero, leaving the existing projection continuous.
      const lift = Math.sin(Math.PI * ring.age) * (1 - ring.age);
      closed *= 1 - lift * ring.strength;
    }
    this.opening = 1 - closed;
    return active;
  }
}
