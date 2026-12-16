// A damped height-field wave equation, integrated at 120 Hz. This is a
// free-surface approximation: liquid volume still comes only from the ledger.
export class FluidSurface {
  readonly count = 65;
  heights = new Float64Array(this.count);
  velocities = new Float64Array(this.count);
  left = 120;
  right = 380;
  level = 250;
  bottom = 430;
  enabled = true;
  slope = 0;
  private accumulator = 0;

  disturb(x: number, velocity: number, radius = 25) {
    if (!this.enabled) return;
    for (let i = 0; i < this.count; i++) {
      const distance = (this.x(i) - x) / radius;
      this.velocities[i] +=
        Math.exp(-distance * distance * 2) *
        Math.max(-180, Math.min(180, velocity));
    }
  }

  x(i: number) {
    return this.left + ((this.right - this.left) * i) / (this.count - 1);
  }
  tilt(slope: number, seconds: number) {
    if (!this.enabled) return;
    const next =
      this.slope +
      (Math.max(-0.3, Math.min(0.3, slope)) - this.slope) *
        (1 - Math.exp(-seconds * 7));
    // The surface lags the moving container, then propagates the displaced water.
    for (let i = 0; i < this.count; i++)
      this.velocities[i] +=
        (this.x(i) - (this.left + this.right) / 2) * (this.slope - next) * 3;
    this.slope = next;
  }
  height(x: number) {
    const index = Math.max(
      0,
      Math.min(
        this.count - 1,
        ((x - this.left) / (this.right - this.left)) * (this.count - 1),
      ),
    );
    const i = Math.floor(index),
      j = Math.min(i + 1, this.count - 1);
    return (
      this.level +
      (x - (this.left + this.right) / 2) * this.slope +
      this.heights[i] * (j - index) +
      this.heights[j] * (index - i || (i === j ? 1 : 0))
    );
  }
  current(x: number, y: number) {
    const i = Math.max(
      1,
      Math.min(
        this.count - 2,
        Math.round(
          ((x - this.left) / (this.right - this.left)) * (this.count - 1),
        ),
      ),
    );
    const depth = Math.exp(-Math.max(0, y - this.level) / 120);
    return {
      x: (this.heights[i - 1] - this.heights[i + 1]) * 0.08 * depth,
      y: this.velocities[i] * 0.008 * depth,
    };
  }
  get activity() {
    return Math.max(
      ...this.heights.map(Math.abs),
      ...this.velocities.map((v) => Math.abs(v) * 0.06),
    );
  }
  reset() {
    this.heights.fill(0);
    this.velocities.fill(0);
    this.accumulator = 0;
    this.slope = 0;
  }
  step(seconds: number) {
    if (!this.enabled) {
      this.reset();
      return;
    }
    this.accumulator += Math.min(Math.max(seconds, 0), 0.05);
    const dt = 1 / 120;
    while (this.accumulator >= dt) {
      // Neumann boundary: waves reflect at the walls. Clamp the free surface
      // near an empty/full vessel to keep water inside the glass.
      for (let i = 0; i < this.count; i++) {
        const h = this.heights[i];
        const laplacian =
          this.heights[Math.max(0, i - 1)] +
          this.heights[Math.min(this.count - 1, i + 1)] -
          2 * h;
        this.velocities[i] +=
          (laplacian * 1500 - h * 5 - this.velocities[i] * 1.7) * dt;
      }
      let mean = 0;
      for (let i = 0; i < this.count; i++) {
        this.heights[i] += this.velocities[i] * dt;
        mean += this.heights[i] / this.count;
      }
      for (let i = 0; i < this.count; i++)
        this.heights[i] = Math.max(-22, Math.min(22, this.heights[i] - mean));
      this.accumulator -= dt;
    }
  }
}
