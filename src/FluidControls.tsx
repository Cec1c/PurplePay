import {
  fluidBounds,
  fluidDefaults,
  finenessOptions,
  type FluidSettings,
} from "../shared/fluidSettings";

export function FluidControls({
  value,
  change,
  demo = false,
}: {
  value: FluidSettings;
  demo?: boolean;
  change: (next: FluidSettings) => void;
}) {
  const classic = value.fluidEngine === "classic";
  const trial = import.meta.env.VITE_STATIC_DEMO === "1" && demo;
  const title = trial ? "本次体验参数" : "流体物理引擎设置";
  function buttons<T extends string | number>(
    label: string,
    items: readonly T[],
    current: T,
    select: (item: T) => void,
    format: (item: T) => string,
  ) {
    return (
      <div className="segmented" role="group" aria-label={label}>
        {items.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => select(item)}
            className={current === item ? "active" : ""}
            aria-pressed={current === item}
          >
            {format(item)}
          </button>
        ))}
      </div>
    );
  }
  function slider(key: keyof typeof fluidBounds, label: string, unit: string) {
    const shown = key === "fluidViscosity" ? value[key].toFixed(2) : value[key];
    return (
      <label>
        <span>
          {label}
          <output>
            {shown}
            {unit}
          </output>
        </span>
        <input
          aria-label={label}
          name={key}
          type="range"
          {...fluidBounds[key]}
          value={value[key]}
          onChange={(e) =>
            change({ ...value, [key]: e.currentTarget.valueAsNumber })
          }
        />
      </label>
    );
  }
  return (
    <section
      className={
        trial ? "fluid-controls" : "default-appearance-settings fluid-controls"
      }
      aria-label={title}
    >
      <div className="appearance-setting-head">
        <strong>{title}</strong>
        <button type="button" onClick={() => change({ ...fluidDefaults })}>
          恢复推荐默认值
        </button>
      </div>
      {buttons(
        "流体引擎",
        ["endoh", "classic"] as const,
        value.fluidEngine,
        (fluidEngine) => change({ ...value, fluidEngine }),
        (id) => (id === "endoh" ? "Endoh · 粒子流体" : "原版 1D · 波浪"),
      )}
      {classic && <small>经典模式会保留以下参数，切回 Endoh 后生效。</small>}
      <fieldset disabled={classic}>
        <div>
          {slider("fluidTimeScale", "时间流速", "%")}
          {buttons(
            "流速快捷设置",
            [80, 100, 120],
            value.fluidTimeScale,
            (fluidTimeScale) => change({ ...value, fluidTimeScale }),
            (n) => n + "%",
          )}
        </div>
        <div>
          <span>精细度</span>
          {buttons(
            "精细度",
            finenessOptions,
            value.fluidFineness,
            (fluidFineness) => change({ ...value, fluidFineness }),
            (n) => ({ 500: "标准", 1000: "细腻", 1400: "极致" })[n] + " " + n,
          )}
        </div>
        {slider("fluidViscosity", "粘稠度", "×")}
        {slider("fluidSpoutHeight", "落水高度", " px")}
      </fieldset>
    </section>
  );
}
