export const finenessOptions = [500, 1000, 1400] as const;
export type FluidSettings = {
  fluidEngine: "endoh" | "classic";
  fluidTimeScale: number;
  fluidFineness: (typeof finenessOptions)[number];
  fluidViscosity: number;
  fluidSpoutHeight: number;
};
export const fluidDefaults: Readonly<FluidSettings> = Object.freeze({
  fluidEngine: "endoh",
  fluidTimeScale: 100,
  fluidFineness: 1000,
  fluidViscosity: 0.35,
  fluidSpoutHeight: 115,
});
export const fluidBounds = {
  fluidTimeScale: { min: 15, max: 150, step: 5 },
  fluidViscosity: { min: 0.2, max: 2, step: 0.05 },
  fluidSpoutHeight: { min: 30, max: 150, step: 5 },
} as const;

type Key = keyof FluidSettings;
const keys = Object.keys(fluidDefaults) as Key[];
function setting(key: Key, v: unknown) {
  if (key === "fluidEngine")
    return v === "classic" || v === "endoh" ? v : undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) return;
  if (key === "fluidFineness") return finenessOptions.find((n) => n === v);
  const { min, max } = fluidBounds[key];
  if (v < min || v > max) return;
  if (key === "fluidViscosity") return Math.round(v * 20) / 20;
  return Number.isInteger(v) ? v : undefined;
}

// Only copy recognized fields. Stored projects may predate some or all settings.
function read(input: unknown, strict: boolean): Partial<FluidSettings> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    if (strict) throw new TypeError("流体设置必须是对象");
    return {};
  }
  const result: Partial<FluidSettings> = {};
  for (const key of keys) {
    if (!Object.hasOwn(input, key)) continue;
    const value = setting(key, (input as Record<string, unknown>)[key]);
    if (value === undefined) {
      if (strict) throw new RangeError("流体参数超出范围或类型错误：" + key);
    } else Object.assign(result, { [key]: value });
  }
  return result;
}
export function validateFluidSettingsPatch(input: unknown) {
  return read(input, true);
}
export function normalizeFluidSettings(input: unknown): FluidSettings {
  return { ...fluidDefaults, ...read(input, false) };
}
