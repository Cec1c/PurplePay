const clamp = (value: number, limit: number) =>
  Math.max(-limit, Math.min(limit, value));

/** Pose in the vessel's 500 × 520 coordinate system; never changes ledger data. */
export class VesselMotion {
  x = 0;
  y = 0;
  angle = 0;
  vx = 0;
  vy = 0;
  angularVelocity = 0;
  accelerationX = 0;
  accelerationY = 0;
  angularAcceleration = 0;
  gravityX = 0;
  gravityY = 0.7;
  held = false;
  private targetX = 0;
  private targetY = 0;
  private targetAngle = 0;
  private accumulator = 0;

  drag(x: number, y: number, travel = 58) {
    this.held = true;
    this.targetX = travel * Math.tanh(x / travel);
    this.targetY = 28 * Math.tanh(y / 60);
    this.targetAngle = 10 * Math.tanh(x / 85);
  }
  release() {
    this.held = false;
    this.targetX = this.targetY = this.targetAngle = 0;
  }
  nudge(x: number, y: number) {
    this.release();
    this.vx += x * 180;
    this.vy += y * 100;
    this.angularVelocity += x * 36;
  }
  reset() {
    this.release();
    this.x =
      this.y =
      this.angle =
      this.vx =
      this.vy =
      this.angularVelocity =
      this.accelerationX =
      this.accelerationY =
      this.angularAcceleration =
      this.gravityX =
      this.accumulator =
        0;
    this.gravityY = 0.7;
  }
  get moving() {
    return (
      this.held ||
      Math.abs(this.x) +
        Math.abs(this.y) +
        Math.abs(this.angle) +
        Math.abs(this.vx) +
        Math.abs(this.vy) +
        Math.abs(this.angularVelocity) >
        0.04
    );
  }
  step(seconds: number, reduced = false) {
    if (reduced) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.angle = this.vx = this.vy = this.angularVelocity = this.gravityX = 0;
      this.accelerationX = this.accelerationY = this.angularAcceleration = 0;
      this.gravityY = 0.7;
      this.accumulator = 0;
      return;
    }
    this.accumulator += Math.min(0.05, Math.max(0, seconds));
    const dt = 1 / 120;
    const previousVx = this.vx,
      previousVy = this.vy,
      previousAngularVelocity = this.angularVelocity;
    let elapsed = 0;
    while (this.accumulator >= dt) {
      const spring = this.held ? 220 : 85,
        damping = this.held ? 26 : 13;
      const ax = (this.targetX - this.x) * spring - this.vx * damping;
      const ay = (this.targetY - this.y) * spring - this.vy * damping;
      this.vx += ax * dt;
      this.vy += ay * dt;
      this.angularVelocity +=
        ((this.targetAngle - this.angle) * 100 - this.angularVelocity * 13) *
        dt;
      this.x = clamp(this.x + this.vx * dt, 68);
      this.y = clamp(this.y + this.vy * dt, 36);
      this.angle = clamp(this.angle + this.angularVelocity * dt, 12);
      const radians = (this.angle * Math.PI) / 180;
      // Gravity in the bottle's moving frame: tilt plus bounded inertia.
      this.gravityX = clamp(0.7 * Math.sin(radians) - ax / 9500, 0.85);
      const inertiaY = Math.max(-0.28, Math.min(0.35, -ay / (11000 * 0.7)));
      this.gravityY = Math.max(
        0.504,
        Math.min(0.945, 0.7 * (Math.cos(radians) + inertiaY)),
      );
      this.accumulator -= dt;
      elapsed += dt;
    }
    if (elapsed) {
      this.accelerationX = (this.vx - previousVx) / elapsed;
      this.accelerationY = (this.vy - previousVy) / elapsed;
      this.angularAcceleration =
        (this.angularVelocity - previousAngularVelocity) / elapsed;
    }
    if (!this.moving) this.reset();
  }
}
