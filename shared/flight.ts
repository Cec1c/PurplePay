const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
export type FlightTarget = {
  id: number;
  x: number;
  y: number;
  depth: number;
  alive: boolean;
  respawn: number;
  hp: number;
};
export class FlightSimulation {
  time = 0;
  heading = 0;
  pitch = 0;
  bank = 0;
  aimHeading = 0;
  aimPitch = 0;
  yawVelocity = 0;
  pitchVelocity = 0;
  score = 0;
  hits = 0;
  shots = 0;
  speed = 890;
  altitude = 4150;
  lock = 0;
  lockId: number | null = null;
  cooldown = 0;
  gunAmmo = 300;
  gunReload = 0;
  gunFiring = false;
  gunShots = 0;
  private gunCooldown = 0;
  bullets: { heading: number; pitch: number; life: number; hit: boolean }[] =
    [];
  flashes: { x: number; y: number; life: number }[] = [];
  missiles: {
    id: number | null;
    x: number;
    y: number;
    tx: number;
    ty: number;
    life: number;
  }[] = [];
  targets: FlightTarget[] = [
    { id: 1, x: 0, y: 0, depth: 1.2, alive: true, respawn: 0, hp: 100 },
    { id: 2, x: -0.64, y: -0.21, depth: 1.8, alive: true, respawn: 0, hp: 100 },
    { id: 3, x: 0.71, y: 0.12, depth: 1.6, alive: true, respawn: 0, hp: 100 },
  ];
  project(target: FlightTarget) {
    return {
      x: (target.x - this.heading) / target.depth,
      y: (target.y - this.pitch) / target.depth,
    };
  }
  step(dt: number, x: number, y: number) {
    dt = clamp(dt, 0, 0.05);
    this.time += dt;
    this.aimHeading = clamp(this.aimHeading + x * dt * 0.6, -1.6, 1.6);
    this.aimPitch = clamp(this.aimPitch + y * dt * 0.5, -0.85, 0.85);
    const yawError = this.aimHeading - this.heading,
      pitchError = this.aimPitch - this.pitch;
    // Mouse aim commands an attitude, not an instantaneous camera rotation.
    // Limit turn rate, ease the acceleration and stop before overshooting.
    const response = 1 - Math.exp(-dt * 5);
    this.yawVelocity +=
      (clamp(yawError * 3.2, -0.65, 0.65) - this.yawVelocity) * response;
    this.pitchVelocity +=
      (clamp(pitchError * 3.2, -0.5, 0.5) - this.pitchVelocity) * response;
    const yawStep = this.yawVelocity * dt,
      pitchStep = this.pitchVelocity * dt;
    if (
      Math.sign(yawStep) === Math.sign(yawError) &&
      Math.abs(yawStep) >= Math.abs(yawError)
    ) {
      this.heading = this.aimHeading;
      this.yawVelocity = 0;
    } else this.heading = clamp(this.heading + yawStep, -1.6, 1.6);
    if (
      Math.sign(pitchStep) === Math.sign(pitchError) &&
      Math.abs(pitchStep) >= Math.abs(pitchError)
    ) {
      this.pitch = this.aimPitch;
      this.pitchVelocity = 0;
    } else this.pitch = clamp(this.pitch + pitchStep, -0.85, 0.85);
    this.bank += (-this.yawVelocity * 0.65 - this.bank) * Math.min(1, dt * 4);
    this.speed += (890 + Math.abs(x) * 130 - y * 90 - this.speed) * dt;
    this.altitude = 4150 - this.pitch * 1200;
    this.cooldown = Math.max(0, this.cooldown - dt);
    let nearest: FlightTarget | undefined,
      distance = 0.16;
    for (const target of this.targets) {
      if (!target.alive) {
        target.respawn -= dt;
        if (target.respawn <= 0) {
          target.alive = true;
          target.hp = 100;
          target.x = clamp(
            this.heading + Math.sin(this.time + target.id) * 0.65,
            -1.3,
            1.3,
          );
          target.y = clamp(
            this.pitch + Math.cos(this.time * 0.7 + target.id) * 0.33,
            -0.65,
            0.65,
          );
        }
        continue;
      }
      target.x += Math.sin(this.time * 0.4 + target.id) * dt * 0.018;
      const p = this.project(target),
        d = Math.hypot(p.x, p.y);
      if (d < distance) {
        nearest = target;
        distance = d;
      }
    }
    // Keep the selected living target through firing and camera movement.
    const selected = this.targets.find((t) => t.id === this.lockId && t.alive);
    if (!selected) {
      this.lockId = nearest?.id ?? null;
      this.lock = 0;
    }
    if (this.lockId !== null) this.lock = Math.min(1, this.lock + dt * 1.5);
    for (const missile of this.missiles) {
      missile.life += dt;
      const target = this.targets.find((t) => t.id === missile.id && t.alive);
      if (target) {
        const p = this.project(target);
        missile.tx = p.x;
        missile.ty = p.y;
      }
      if (missile.life >= 0.72 && target) {
        this.damage(target, 100);
      }
    }
    this.missiles = this.missiles.filter((m) => m.life < 0.72);
    this.gunReload = Math.max(0, this.gunReload - dt);
    if (this.gunAmmo === 0 && this.gunReload === 0) this.gunAmmo = 300;
    // 40 rounds/second. Projectiles keep their firing direction; no homing.
    if (this.gunFiring && !this.gunReload) {
      this.gunCooldown -= dt;
      while (this.gunCooldown <= 0 && this.gunAmmo > 0) {
        this.gunAmmo--;
        this.gunShots++;
        const phase = this.gunShots * 2.39996;
        this.bullets.push({
          heading: this.heading + Math.cos(phase) * 0.012,
          pitch: this.pitch + Math.sin(phase) * 0.009,
          life: 0,
          hit: false,
        });
        this.gunCooldown += 1 / 40;
        if (this.gunAmmo === 0) this.gunReload = 2;
      }
    } else this.gunCooldown = 0;
    for (const bullet of this.bullets) {
      bullet.life += dt;
      if (!bullet.hit && bullet.life >= 0.18) {
        bullet.hit = true;
        const target = this.targets
          .filter((t) => t.alive)
          .sort((a, b) => a.depth - b.depth)
          .find(
            (t) =>
              Math.hypot(
                (t.x - bullet.heading) / t.depth,
                (t.y - bullet.pitch) / t.depth,
              ) < 0.045,
          );
        if (target) this.damage(target, 22);
      }
    }
    this.bullets = this.bullets.filter((b) => b.life < 0.3);
    this.flashes.forEach((f) => (f.life += dt));
    this.flashes = this.flashes.filter((f) => f.life < 0.8);
  }
  fire() {
    if (this.cooldown > 0) return false;
    this.cooldown = 0.8;
    this.shots++;
    const target =
      this.lock >= 1
        ? this.targets.find((t) => t.id === this.lockId && t.alive)
        : undefined;
    const p = target ? this.project(target) : { x: 0, y: 0 };
    this.missiles.push({
      id: target?.id ?? null,
      x: this.shots % 2 ? -0.18 : 0.18,
      y: 0.68,
      tx: p.x,
      ty: p.y,
      life: 0,
    });
    return true;
  }
  switchTarget() {
    const living = this.targets.filter((t) => t.alive);
    const index = living.findIndex((t) => t.id === this.lockId);
    const next = living[(index + 1) % living.length];
    if (next?.id !== this.lockId) {
      this.lockId = next?.id ?? null;
      this.lock = 0;
    }
  }
  private damage(target: FlightTarget, amount: number) {
    if (!target.alive) return;
    target.hp = Math.max(0, target.hp - amount);
    if (target.hp > 0) return;
    target.alive = false;
    target.respawn = 3;
    this.hits++;
    this.score += 100;
    const p = this.project(target);
    this.flashes.push({ ...p, life: 0 });
    if (this.lockId === target.id) {
      this.lockId = null;
      this.lock = 0;
    }
  }
  look(dx: number, dy: number) {
    // Browser movementY is negative upward: negative pitch means nose up.
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.aimHeading = clamp(
      this.aimHeading + clamp(dx, -100, 100) * 0.0025,
      -1.6,
      1.6,
    );
    this.aimPitch = clamp(
      this.aimPitch + clamp(dy, -100, 100) * 0.0022,
      -0.85,
      0.85,
    );
  }
}
