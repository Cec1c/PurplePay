import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  Droplet,
  LayoutDashboard,
  ChevronDown,
  Settings2,
  ReceiptText,
  RefreshCw,
  Sun,
  Moon,
  Download,
  CalendarDays,
  Wallet,
  Activity,
  FileText,
  Plane,
  QrCode,
  Link2,
  UsersRound,
} from "lucide-react";
import type {
  Bootstrap,
  DashboardData,
  DayStats,
  Receipt,
  SuspectedCreditsResponse,
} from "./types";
import {
  api,
  date,
  money,
  readQuery,
  peekQuery,
  invalidateQueries,
} from "./api";
import { ADMIN_TAB_META, AdminPanel, isAdminTab, type AdminTab } from "./Admin";
import { ErrorMessage, BrandEmblem } from "./ui";
import "./dashboard.css";

type DashboardSection = "overview" | AdminTab;

function readSectionFromHash(): DashboardSection {
  if (location.hash.startsWith("#admin/")) {
    const sub = location.hash.slice("#admin/".length);
    if (isAdminTab(sub)) return sub;
  }
  return "overview";
}

export function Dashboard({
  data,
  theme,
  onTheme,
  onBack,
  onChanged,
  onReceipt,
}: {
  data: Bootstrap;
  theme: string;
  onTheme: () => void;
  onBack: () => void;
  onChanged: () => Promise<void>;
  onReceipt: (receipt: Receipt) => void;
}) {
  const [navOpen, setNavOpen] = useState(false);
  const [stats, setStats] = useState<DashboardData | null>(null);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [section, setSection] = useState<DashboardSection>(readSectionFromHash);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [pendingCredits, setPendingCredits] = useState<number>(0);
  const sequence = useRef(0);

  useEffect(() => {
    const sync = () => setSection(readSectionFromHash());
    addEventListener("hashchange", sync);
    return () => removeEventListener("hashchange", sync);
  }, []);

  const navigate = (next: DashboardSection) => {
    if (next === "overview" && section !== "overview" && dirty) {
      if (!window.confirm("放弃当前未保存的修改？")) return;
      setDirty(false);
    }
    setNavOpen(false);
    const targetHash = next === "overview" ? "#admin" : `#admin/${next}`;
    if (location.hash !== targetHash) {
      history.replaceState(
        null,
        "",
        location.pathname + location.search + targetHash,
      );
    }
    setSection(next);
    window.scrollTo({ top: 0 });
  };

  const handleBack = () => {
    if (dirty && !window.confirm("放弃当前未保存的修改？")) return;
    onBack();
  };

  const scheduledLoad = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const load = useCallback(
    async (fresh = false) => {
      clearTimeout(scheduledLoad.current);
      if (fresh) invalidateQueries();
      const query = `/admin/dashboard?days=${days}`;
      const cached = peekQuery<DashboardData>(query);
      if (cached) setStats(cached);
      const token = ++sequence.current;
      setBusy(true);
      setError("");
      try {
        const next = await readQuery<DashboardData>(query);
        if (token === sequence.current) setStats(next);
        api<SuspectedCreditsResponse>("/admin/unmatched-credits")
          .then((res) => {
            if (token === sequence.current)
              setPendingCredits(res.summary.pendingCount);
          })
          .catch(() => {});
      } catch (e) {
        if (
          token === sequence.current &&
          !(e instanceof DOMException && e.name === "AbortError")
        )
          setError(e instanceof Error ? e.message : "读取失败");
      } finally {
        if (token === sequence.current) setBusy(false);
      }
    },
    [days],
  );
  const inOverview = section === "overview";
  useEffect(() => {
    // A pool event can arrive before the admin write clears its read cache.
    // Let the post-save refresh supersede that background read on subpages.
    if (inOverview) void load();
    else scheduledLoad.current = setTimeout(() => void load(), 150);
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 60000);
    return () => {
      clearTimeout(scheduledLoad.current);
      clearInterval(timer);
      sequence.current++;
    };
  }, [load, inOverview, data.updatedAt, data.project.revision]);
  const current =
    stats?.calendar.find((day) => day.date === selected) ||
    stats?.calendar.at(-1);
  const maxHeat = Math.max(
    1,
    ...(stats?.calendar.map((day) => day.count) || []),
  );
  const maxTrend = Math.max(
    100,
    ...(stats?.series.flatMap((day) => [
      day.income,
      day.expense,
      Math.abs(day.adjustment),
    ]) || []),
  );
  const showAdjustment = stats?.series.some((day) => day.adjustment !== 0);
  const exportCsv = () => {
    if (!stats) return;
    const rows = [
      "日期,收入(元),支出(元),调整(元),净变动(元),捐赠笔数",
      ...stats.series.map((day) =>
        [
          day.date,
          day.income / 100,
          day.expense / 100,
          day.adjustment / 100,
          day.net / 100,
          day.count,
        ].join(","),
      ),
    ];
    const url = URL.createObjectURL(
      new Blob(["\ufeff" + rows.join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `PurplePay-${stats.days}天-${stats.calendar.at(-1)?.date}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const selectedSummary = (day: DayStats) =>
    `${day.date} · ${day.count} 笔 · 收入 ¥${money(day.income)} · 支出 ¥${money(day.expense)} · 调整 ¥${money(day.adjustment)}`;

  const navItems: {
    key: DashboardSection;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }[] = [
    { key: "overview", label: "概览", icon: LayoutDashboard },
    {
      key: "reconcile",
      label: "款项匹配",
      icon: Link2,
      badge: pendingCredits,
    },
    { key: "withdraw", label: "登记支出", icon: ReceiptText },
    { key: "settings", label: "页面与项目", icon: Settings2 },
    { key: "content", label: "项目说明", icon: FileText },
    { key: "payment", label: "付款说明", icon: QrCode },
    { key: "easter", label: "飞行彩蛋", icon: Plane },
    { key: "members", label: "成员权限", icon: UsersRound },
  ];

  const activeMeta = section === "overview" ? null : ADMIN_TAB_META[section];

  return (
    <div className="dashboard-shell">
      <aside className="dash-sidebar">
        <a
          className="dash-brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            handleBack();
          }}
        >
          <BrandEmblem size={26} />
          <span>
            PurplePay<small>管理后台</small>
          </span>
        </a>
        <button
          type="button"
          aria-controls="admin-navigation"
          aria-expanded={navOpen}
          className="dash-nav-toggle"
          onClick={() => setNavOpen(!navOpen)}
        >
          {activeMeta?.label || "概览"} <ChevronDown size={16} />
        </button>
        <nav
          aria-label="后台导航"
          id="admin-navigation"
          className={navOpen ? "is-open" : undefined}
        >
          {navItems.map(({ key, label, icon: Icon, badge }) => (
            <button
              key={key}
              className={section === key ? "active" : ""}
              aria-current={section === key ? "page" : undefined}
              onClick={() => navigate(key)}
            >
              <Icon size={18} />
              <span>{label}</span>
              {badge && badge > 0 ? (
                <b className="dash-nav-count">{badge}</b>
              ) : null}
            </button>
          ))}
        </nav>
        <button className="dash-return" onClick={handleBack}>
          <ArrowLeft size={17} />
          返回资金池
        </button>
        <span className="dash-sidebar-foot">{data.project.name}</span>
      </aside>
      <div className="dash-workspace">
        <header className="dash-topbar">
          <span>工作台 / {activeMeta ? activeMeta.label : "概览"}</span>
          <div>
            {data.mode === "demo" && (
              <span className="dash-badge">演示数据</span>
            )}
            {dirty && (
              <span className="dash-unsaved" role="status">
                有未保存更改
              </span>
            )}
            <span className="dash-user">{data.viewer.name}</span>
            <button
              className="icon-button"
              aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              onClick={onTheme}
            >
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>
        <main
          className="dash-main query-surface"
          data-section={section === "easter" ? undefined : section}
          id="main"
          aria-busy={section === "overview" ? busy : undefined}
        >
          {activeMeta ? (
            <div className="dash-admin-page">
              <div className="dash-heading">
                <div>
                  <span className="tiny-label">{activeMeta.code}</span>
                  <h1>{activeMeta.title}</h1>
                  <p className="dash-subtitle">{activeMeta.desc}</p>
                </div>
                <div className="dash-heading-actions">
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => navigate("overview")}
                  >
                    <LayoutDashboard size={15} />
                    返回概览
                  </button>
                </div>
              </div>
              <section className="dash-card dash-admin-panel">
                <AdminPanel
                  data={data}
                  tab={section as AdminTab}
                  onChanged={async () => {
                    await onChanged();
                    await load();
                  }}
                  onWithdraw={() => {
                    void load();
                  }}
                  onDirtyChange={setDirty}
                  onPendingCountChange={setPendingCredits}
                />
              </section>
            </div>
          ) : (
            <>
              <div className="dash-heading">
                <div>
                  <span className="tiny-label">OVERVIEW</span>
                  <h1>共建概览</h1>
                </div>
                <div className="dash-heading-actions">
                  <span className="dash-updated">
                    {stats
                      ? new Date(stats.generatedAt).toLocaleTimeString(
                          "zh-CN",
                          {
                            hour12: false,
                            timeZone: "Asia/Shanghai",
                          },
                        )
                      : "—"}{" "}
                    · 北京时间
                  </span>
                  <button
                    className="secondary"
                    onClick={() => void load(true)}
                    disabled={busy}
                  >
                    <RefreshCw size={15} className={busy ? "spin" : ""} />
                    刷新
                  </button>
                </div>
              </div>
              <ErrorMessage message={error} />
              {!stats ? (
                <div className="dash-empty" role="status">
                  {error ? "数据未加载" : "正在读取账本…"}
                </div>
              ) : (
                <>
                  {pendingCredits > 0 && (
                    <button
                      type="button"
                      className="dash-pending-banner"
                      onClick={() => navigate("reconcile")}
                    >
                      <Link2 size={16} />
                      <span>
                        当前有 <strong>{pendingCredits} 笔</strong>{" "}
                        疑似款项待核对归属，确认后即可汇入资金池
                      </span>
                      <b>
                        前往处理
                        <ArrowUpRight size={15} />
                      </b>
                    </button>
                  )}
                  <div className="dash-metrics">
                    {[
                      {
                        title: "资金池余额",
                        value: stats.totals.balance,
                        icon: Wallet,
                        note: `目标 ¥${money(stats.totals.project.goal, stats.totals.project.goal % 100 ? 2 : 0)}`,
                        tone: "accent",
                      },
                      {
                        title: "今日收入",
                        value: stats.today.income,
                        icon: ArrowDownLeft,
                        note: `${stats.today.count} 笔 · 支出 ¥${money(stats.today.expense)}`,
                        tone: "mint",
                      },
                      {
                        title: "近七日收入",
                        value: stats.sevenDays.income,
                        icon: CalendarDays,
                        note: `${stats.sevenDays.count} 笔 · 支出 ¥${money(stats.sevenDays.expense)}`,
                        tone: "blue",
                      },
                      {
                        title: "累计支出",
                        value: stats.totals.withdrawn,
                        icon: ArrowUpRight,
                        note: `累计汇入 ¥${money(stats.totals.raised)}`,
                        tone: "rose",
                      },
                    ].map(({ title, value, icon: Icon, note, tone }) => (
                      <section
                        className={`dash-card dash-metric ${tone}`}
                        key={title}
                      >
                        <div>
                          <span>{title}</span>
                          <Icon size={19} />
                        </div>
                        <strong>
                          <small>¥</small>
                          {money(value)}
                        </strong>
                        <p>{note}</p>
                      </section>
                    ))}
                  </div>
                  <div className="dash-grid">
                    <section className="dash-card dash-trend">
                      <div className="dash-card-heading">
                        <h2>收支趋势</h2>
                        <div className="dash-ranges" aria-label="统计时间范围">
                          {[7, 30, 90].map((n) => (
                            <button
                              key={n}
                              aria-pressed={days === n}
                              className={days === n ? "active" : ""}
                              onClick={() => setDays(n)}
                            >
                              {n} 天
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="dash-trend-summary">
                        <strong>¥{money(stats.period.income)}</strong>
                        <span>收入</span>
                        <span className="dash-trend-expense">
                          支出 ¥{money(stats.period.expense)}
                        </span>
                      </div>
                      <div className="dash-plot" data-days={stats.days}>
                        <div className="dash-chart-axis">
                          <span>¥{money(maxTrend, 0)}</span>
                          <span>0</span>
                        </div>
                        <div
                          className="dash-chart"
                          aria-label={`最近 ${stats.days} 天收支，单位元`}
                        >
                          {!stats.period.income &&
                            !stats.period.expense &&
                            !stats.period.adjustment && (
                              <span className="dash-zero">本期暂无收支</span>
                            )}
                          {stats.series.map((day) => (
                            <button
                              key={day.date}
                              aria-label={selectedSummary(day)}
                              title={selectedSummary(day)}
                              className={`dash-bar-group ${current?.date === day.date ? "selected" : ""}`}
                              aria-pressed={current?.date === day.date}
                              onPointerEnter={(event) => {
                                if (event.pointerType === "mouse")
                                  setSelected(day.date);
                              }}
                              onClick={() => setSelected(day.date)}
                              onFocus={() => setSelected(day.date)}
                            >
                              <span className="dash-bars">
                                <i
                                  className="income"
                                  style={{
                                    height: `${(day.income / maxTrend) * 100}%`,
                                  }}
                                />
                                <i
                                  className="expense"
                                  style={{
                                    height: `${(day.expense / maxTrend) * 100}%`,
                                  }}
                                />
                                {showAdjustment && (
                                  <i
                                    className="adjustment"
                                    style={{
                                      height: `${(Math.abs(day.adjustment) / maxTrend) * 100}%`,
                                    }}
                                  />
                                )}
                              </span>
                            </button>
                          ))}
                          <div className="dash-chart-dates" aria-hidden="true">
                            {stats.series.map((day, i) =>
                              i === 0 ||
                              i === stats.series.length - 1 ||
                              (stats.days === 7 && i % 2 === 0) ? (
                                <span key={day.date}>
                                  {day.date.slice(5).replace("-", "/")}
                                </span>
                              ) : null,
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="dash-chart-legend">
                        <span>
                          <i className="income" />
                          收入
                        </span>
                        <span>
                          <i className="expense" />
                          支出
                        </span>
                        {showAdjustment && (
                          <span>
                            <i className="adjustment" />
                            调整绝对值
                          </span>
                        )}
                        <button className="text-button" onClick={exportCsv}>
                          <Download size={14} />
                          导出
                        </button>
                      </div>
                      {current && (
                        <p className="dash-selection" aria-live="polite">
                          {selectedSummary(current)}
                        </p>
                      )}
                      <details className="dash-data-table">
                        <summary>查看每日明细</summary>
                        <div className="dash-table-scroll">
                          <table>
                            <thead>
                              <tr>
                                <th>日期</th>
                                <th>收入</th>
                                <th>支出</th>
                                <th>调整</th>
                                <th>笔数</th>
                              </tr>
                            </thead>
                            <tbody>
                              {stats.series.map((day) => (
                                <tr key={day.date}>
                                  <td>{day.date}</td>
                                  <td>¥{money(day.income)}</td>
                                  <td>¥{money(day.expense)}</td>
                                  <td>¥{money(day.adjustment)}</td>
                                  <td>{day.count}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    </section>
                    <section className="dash-card dash-categories">
                      <div className="dash-card-heading">
                        <h2>支出去向</h2>
                        <ReceiptText size={17} />
                      </div>
                      <strong className="dash-category-total">
                        ¥{money(stats.totals.withdrawn)}
                      </strong>
                      <div className="dash-category-list">
                        {stats.categories.length ? (
                          stats.categories.map((item, i) => (
                            <div key={item.category}>
                              <div>
                                <span>
                                  <i
                                    style={{
                                      background: `hsl(${265 + i * 28} 58% 72%)`,
                                    }}
                                  />
                                  {item.category}
                                </span>
                                <b>¥{money(item.amount)}</b>
                              </div>
                              <div className="dash-category-track">
                                <i
                                  style={{
                                    width: `${(item.amount / Math.max(1, stats.totals.withdrawn)) * 100}%`,
                                    background: `hsl(${265 + i * 28} 58% 72%)`,
                                  }}
                                />
                              </div>
                              <small>
                                {item.count} 笔 · 占支出{" "}
                                {(
                                  (item.amount /
                                    Math.max(1, stats.totals.withdrawn)) *
                                  100
                                ).toFixed(1)}
                                %
                              </small>
                            </div>
                          ))
                        ) : (
                          <p className="dash-empty">暂无支出</p>
                        )}
                      </div>
                      <button
                        className="secondary full-width"
                        onClick={() => navigate("withdraw")}
                      >
                        登记支出
                        <ArrowUpRight size={16} />
                      </button>
                    </section>
                    <section className="dash-card dash-heatmap">
                      <div className="dash-card-heading">
                        <h2>捐赠热力图</h2>
                        <input
                          className="dash-date-picker"
                          type="date"
                          aria-label="热力图日期"
                          min={stats.calendar[0].date}
                          max={stats.calendar.at(-1)?.date}
                          value={current?.date || ""}
                          onInput={(event) =>
                            setSelected(event.currentTarget.value)
                          }
                          onChange={(event) =>
                            setSelected(event.currentTarget.value)
                          }
                        />
                      </div>
                      <div className="dash-heat-scroll">
                        <div className="dash-weekdays">
                          <span>一</span>
                          <span>三</span>
                          <span>五</span>
                          <span>日</span>
                        </div>
                        <div className="dash-heat-grid">
                          {Array.from(
                            {
                              length:
                                (new Date(
                                  stats.calendar[0].date + "T00:00:00Z",
                                ).getUTCDay() +
                                  6) %
                                7,
                            },
                            (_, i) => (
                              <span key={`empty-${i}`} />
                            ),
                          )}
                          {stats.calendar.map((day) => (
                            <button
                              key={day.date}
                              className={`${day.count ? "has-value" : ""} ${current?.date === day.date ? "selected" : ""}`}
                              style={
                                {
                                  "--heat": day.count
                                    ? 0.2 + Math.sqrt(day.count / maxHeat) * 0.8
                                    : 0,
                                } as React.CSSProperties
                              }
                              onClick={() => setSelected(day.date)}
                              onFocus={() => setSelected(day.date)}
                              aria-label={selectedSummary(day)}
                              title={selectedSummary(day)}
                            />
                          ))}
                        </div>
                      </div>
                      <div className="dash-heat-footer">
                        <span>
                          {stats.calendar[0].date} —{" "}
                          {stats.calendar.at(-1)?.date}
                        </span>
                        <span>
                          少 <i />
                          <i />
                          <i />
                          <i /> 多
                        </span>
                      </div>
                      {current && (
                        <p className="dash-selection" aria-live="polite">
                          {selectedSummary(current)}
                        </p>
                      )}
                    </section>
                    <section className="dash-card dash-quick">
                      <div className="dash-card-heading">
                        <h2>项目</h2>
                        <Activity size={17} />
                      </div>
                      <div className="dash-project-status">
                        <span>{data.project.name}</span>
                        <strong>
                          {((data.balance / data.project.goal) * 100).toFixed(
                            1,
                          )}
                          %
                        </strong>
                        <div className="progress-track">
                          <span
                            style={{
                              width: `${Math.max(0, Math.min(100, (data.balance / data.project.goal) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                      <button onClick={() => navigate("reconcile")}>
                        <Link2 size={18} />
                        <span>
                          疑似款项匹配
                          <small>
                            {pendingCredits > 0
                              ? `${pendingCredits} 笔待核对入池`
                              : "核对差额或直接转账流水"}
                          </small>
                        </span>
                        <ArrowUpRight size={17} />
                      </button>
                      <button onClick={() => navigate("settings")}>
                        <Settings2 size={18} />
                        <span>
                          页面与项目<small>说明、公告、目标与皮肤</small>
                        </span>
                        <ArrowUpRight size={17} />
                      </button>
                      <button onClick={() => navigate("members")}>
                        <UsersRound size={18} />
                        <span>
                          成员权限<small>管理站点成员与权限</small>
                        </span>
                        <ArrowUpRight size={17} />
                      </button>
                      <button onClick={handleBack}>
                        <Droplet size={18} />
                        <span>查看前台</span>
                        <ArrowUpRight size={17} />
                      </button>
                    </section>
                    <section className="dash-card dash-recent">
                      <div className="dash-card-heading">
                        <h2>最近流水</h2>
                        <span>最近 {stats.recent.length} 条</span>
                      </div>
                      <div className="dash-table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>记名 / 用途</th>
                              <th>类型</th>
                              <th>入账时间</th>
                              <th>金额</th>
                            </tr>
                          </thead>
                          <tbody>
                            {stats.recent.map((entry) => (
                              <tr key={entry.id}>
                                <td>
                                  <strong>
                                    {entry.kind === "withdrawal"
                                      ? entry.note
                                      : entry.name}
                                  </strong>
                                  {entry.kind === "withdrawal" && (
                                    <button
                                      className="text-button"
                                      onClick={async () => {
                                        try {
                                          const docs = await api<{
                                            rows: Receipt[];
                                          }>("/receipts");
                                          const receipt = docs.rows.find(
                                            (r) => r.id === entry.reference,
                                          );
                                          if (receipt) onReceipt(receipt);
                                        } catch (e) {
                                          setError(
                                            e instanceof Error
                                              ? e.message
                                              : "读取失败",
                                          );
                                        }
                                      }}
                                    >
                                      凭证
                                    </button>
                                  )}
                                </td>
                                <td>
                                  <span className={`dash-kind ${entry.kind}`}>
                                    {entry.kind === "donation"
                                      ? "捐赠"
                                      : entry.kind === "withdrawal"
                                        ? "支出"
                                        : "调整"}
                                  </span>
                                </td>
                                <td>{date(entry.created)}</td>
                                <td
                                  className={
                                    entry.amount >= 0
                                      ? "dash-positive"
                                      : "dash-negative"
                                  }
                                >
                                  {entry.amount >= 0 ? "+" : "−"}¥
                                  {money(Math.abs(entry.amount))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {!stats.recent.length && (
                          <p className="dash-empty">暂无流水</p>
                        )}
                      </div>
                    </section>
                  </div>
                </>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
