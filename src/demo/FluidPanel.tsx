import { useState } from "react";
import { Droplet, Waves, Undo2 } from "lucide-react";
import { api } from "../api";
import { FluidControls } from "../FluidControls";
import type { FluidSettings } from "../../shared/fluidSettings";

export function FluidPanel({
  settings,
  onChange,
  onReset,
  onShake,
  onInject,
}: {
  settings: FluidSettings;
  onChange: (value: FluidSettings) => void;
  onReset: () => void;
  onShake: () => void;
  onInject: (amount: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  function reveal() {
    const vessel = document.querySelector(".hero-vessel .vessel-art");
    const box = vessel?.getBoundingClientRect();
    if (box && (box.top < 0 || box.bottom > innerHeight)) {
      vessel?.scrollIntoView({
        block: "center",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
  }
  async function inject(yuan: number) {
    if (busy) return;
    setBusy(true);
    try {
      const { received } = await api<{ received: number }>(
        "/demo/inject",
        "POST",
        { amount: yuan * 100 },
      );
      onInject(received);
      setFeedback(`已注入 ¥${yuan} 演示金额`);
      reveal();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "演示注水失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="fluid-panel" className="fluid-panel" aria-label="流体体验面板">
      <div className="fluid-panel-inner">
        <div className="fluid-actions">
          <strong>
            <Droplet size={16} /> 模拟注水
          </strong>
          <div className="fluid-amounts">
            {[10, 50, 200].map((yuan) => (
              <button
                type="button"
                disabled={busy}
                key={yuan}
                onClick={() => void inject(yuan)}
              >
                +¥{yuan}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="fluid-shake"
            onClick={() => {
              onShake();
              reveal();
            }}
          >
            <Waves size={16} />
            摇晃容器
          </button>
          <small role="status">{feedback || "仅更新本地演示记录"}</small>
        </div>
        <div className="trial-settings">
          <FluidControls value={settings} change={onChange} demo />
          <div className="trial-hint">
            <small>切至演示后台可持久保存默认配置</small>
            <button type="button" onClick={onReset}>
              <Undo2 size={13} />
              跟随后台
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
