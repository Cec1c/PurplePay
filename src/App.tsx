import {
  normalizeFluidSettings,
  type FluidSettings,
} from "../shared/fluidSettings";
import { FluidPanel } from "./demo/FluidPanel";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Trophy,
  Droplets,
  ExternalLink,
  FileText,
  History,
  RefreshCw,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Menu,
  Moon,
  Activity,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Snowflake,
  Scaling,
  Sun,
  UsersRound,
  X,
} from "lucide-react";
import {
  api,
  ago,
  date,
  money,
  setCsrf,
  readQuery,
  readFreshQuery,
  peekStaleQuery,
  seedQuery,
  invalidateQueries,
  staticDemo,
  connectDemoPool,
} from "./api";
import {
  isCount,
  isTimestamp,
  readPersistedPool,
  writePersistedBootstrap,
  writePersistedLedgerAndReceipts,
  writePersistedPoolUpdate,
} from "./persistentCache";
import { ChunkErrorBoundary } from "./ChunkErrorBoundary";
import type { Bootstrap, Entry, Order, Pool, Receipt } from "./types";
import {
  chooseVessel,
  levelRatio,
  personalSkins,
  personalVessels as vessels,
  skins,
} from "./vessels";
import type { PersonalSkinId, VesselId } from "./vessels";
import { Vessel } from "./Vessel";
import { Payment } from "./Payment";
import { Avatar, ErrorMessage, Modal, BrandEmblem } from "./ui";
import { LocalAuth, ProfileEditor } from "./Account";
import { FlightExperience, useFlightEgg } from "./FlightExperience";
import "./query.css";

const Dashboard = lazy(() =>
  import("./Dashboard").then((m) => ({ default: m.Dashboard })),
);
const Markdown = lazy(() =>
  import("./Markdown").then((m) => ({ default: m.Markdown })),
);

type Dialog =
  "login" | "appearance" | "about" | "admin" | "account" | "admin-login" | null;
const isAdminHash = () =>
  location.hash === "#admin" || location.hash.startsWith("#admin/");
const ledgerRetryDelays = [250, 750];
const displayDate = (time: number) =>
  isTimestamp(time) ? date(time) : "时间未知";

export function App() {
  const [adminPage, setAdminPage] = useState(isAdminHash);
  // Sand mode is parked. Keep its renderer/model for later experiments;
  // ignore the previous local preference and expose crystal mode only.
  useEffect(() => {
    const change = () => setAdminPage(isAdminHash());
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  const initialHydrated = useRef<
    ReturnType<typeof readPersistedPool> | undefined
  >(undefined);
  if (initialHydrated.current === undefined) {
    initialHydrated.current =
      staticDemo || isAdminHash() ? null : readPersistedPool();
    if (initialHydrated.current?.ledger) {
      seedQuery(
        "/ledger?kind=donation&page=1&sort=latest",
        initialHydrated.current.ledger,
        0,
      );
    }
    if (initialHydrated.current?.receipts) {
      seedQuery(
        "/receipts",
        { rows: initialHydrated.current.receipts, canView: false },
        0,
      );
    }
  }
  const [data, setData] = useState<Bootstrap | null>(
      () => initialHydrated.current?.bootstrap ?? null,
    ),
    [bootReady, setBootReady] = useState(false),
    [bootError, setBootError] = useState(""),
    [fatal, setFatal] = useState(""),
    [dialog, setDialog] = useState<Dialog>(null);
  const [userTheme, setUserTheme] = useState<"dark" | "light" | null>(() => {
      const q = new URLSearchParams(location.search).get("theme");
      if (q === "dark" || q === "light") return q;
      const saved = localStorage.getItem("purplepay.user.theme");
      return saved === "dark" || saved === "light" ? saved : null;
    }),
    [skin, setSkin] = useState<PersonalSkinId | null>(() => {
      const q = new URLSearchParams(location.search).get("skin");
      const fromQuery = personalSkins.find((s) => s.id === q);
      if (fromQuery) return fromQuery.id;
      const saved = localStorage.getItem("purplepay.skin");
      return personalSkins.find((s) => s.id === saved)?.id ?? null;
    }),
    [userVessel, setUserVessel] = useState<VesselId | "auto" | null>(() => {
      const q = new URLSearchParams(location.search).get("vessel");
      if (q === "auto") return "auto";
      const fromQuery = vessels.find((v) => v.id === q)?.id;
      if (fromQuery) return fromQuery;
      const saved = localStorage.getItem("purplepay.user.vessel");
      if (saved === "auto") return "auto";
      return vessels.find((v) => v.id === saved)?.id || null;
    }),
    [impulse, setImpulse] = useState(0),
    [impact, setImpact] = useState(0),
    [shake, setShake] = useState(0),
    [panelOpen, setPanelOpen] = useState(false),
    [trial, setTrial] = useState<{
      revision: number;
      value: FluidSettings;
    } | null>(null);
  function onImpact(received: number) {
    setImpact(received);
    setImpulse((n) => n + 1);
  }
  const [ledger, setLedger] = useState<{ rows: Entry[]; total: number }>(
      () => initialHydrated.current?.ledger ?? { rows: [], total: 0 },
    ),
    [receipts, setReceipts] = useState<Receipt[]>(
      () => initialHydrated.current?.receipts ?? [],
    ),
    [ledgerView, setLedgerView] = useState<"donations" | "receipts">(
      "donations",
    ),
    [sort, setSort] = useState<"latest" | "cumulative">("latest"),
    [page, setPage] = useState(1),
    [ledgerKey, setLedgerKey] = useState(() =>
      initialHydrated.current?.ledger ? "latest/1" : "",
    ),
    [loadingLedger, setLoadingLedger] = useState(false),
    [ledgerError, setLedgerError] = useState("");
  const [notice, setNotice] = useState(""),
    [live, setLive] = useState(true),
    [receipt, setReceipt] = useState<Receipt | null>(null),
    [menu, setMenu] = useState(false);
  const [authBusy, setAuthBusy] = useState(false),
    [authError, setAuthError] = useState(""),
    [adminKey, setAdminKey] = useState("");
  const [myOrders, setMyOrders] = useState<Order[] | null>(null),
    [myOrdersError, setMyOrdersError] = useState("");
  const [previewGoal, setPreviewGoal] = useState<number | null>(null),
    [previewFill, setPreviewFill] = useState(74);
  const lastLedger = useRef(0),
    syncedLedgerAt = useRef<number | null>(null),
    ledgerIncomplete = useRef(false),
    ledgerInFlight = useRef(false),
    pendingLedger = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined,
    ),
    currentLoadLedger = useRef<((fresh?: boolean) => Promise<void>) | null>(
      null,
    ),
    ledgerRequest = useRef(0),
    poolSequence = useRef(0),
    latestPool = useRef<{ sequence: number; pool: Pool } | null>(null),
    bootstrapInFlight = useRef<Promise<void> | null>(null),
    lastSyncAt = useRef(0);
  const bootReadyRef = useRef(bootReady);
  bootReadyRef.current = bootReady;
  const modeRef = useRef(data?.mode);
  modeRef.current = data?.mode;
  const hasDataRef = useRef(Boolean(data));
  hasDataRef.current = Boolean(data);
  const syncLedgerVersion = useCallback((version: number) => {
    if (lastLedger.current !== version) {
      lastLedger.current = version;
      ledgerRequest.current++;
      ledgerInFlight.current = false;
      setLoadingLedger(false);
      clearTimeout(pendingLedger.current);
      pendingLedger.current = undefined;
      if (bootReadyRef.current) invalidateQueries();
    }
    if (
      !currentLoadLedger.current ||
      ledgerInFlight.current ||
      pendingLedger.current !== undefined ||
      (!ledgerIncomplete.current && syncedLedgerAt.current === version)
    )
      return;
    // Let the new balance paint and coalesce reads with the write response.
    pendingLedger.current = setTimeout(() => {
      pendingLedger.current = undefined;
      if (version === lastLedger.current)
        void currentLoadLedger.current?.(true);
    }, 100);
  }, []);
  // HTTP reads take their place when issued, SSE snapshots when received.
  // Keep session and CSRF fields exclusively on the bootstrap response.
  const selectPool = useCallback(
    (next: Pool, sequence: number) => {
      const latest = latestPool.current;
      const { balance, raised, withdrawn, contributions, project, updatedAt } =
        next;
      if (
        latest &&
        (updatedAt < latest.pool.updatedAt ||
          (updatedAt === latest.pool.updatedAt && sequence < latest.sequence))
      )
        return latest;
      const pool = {
        balance,
        raised,
        withdrawn,
        contributions,
        project,
        updatedAt,
      };
      latestPool.current = { sequence, pool };
      lastSyncAt.current = Date.now();
      syncLedgerVersion(updatedAt);
      return latestPool.current;
    },
    [syncLedgerVersion],
  );
  const refresh = useCallback(async () => {
    if (bootstrapInFlight.current) return bootstrapInFlight.current;
    const sequence = ++poolSequence.current;
    const job = (async () => {
      const next = await api<Bootstrap>("/bootstrap");
      setCsrf(next.csrf);
      const { pool } = selectPool(next, sequence);
      const bootstrap = { ...next, ...pool };
      setData(bootstrap);
      setBootReady(true);
      setBootError("");
      setFatal("");
      writePersistedBootstrap(bootstrap);
    })().finally(() => {
      if (bootstrapInFlight.current === job) bootstrapInFlight.current = null;
    });
    bootstrapInFlight.current = job;
    return job;
  }, [selectPool]);
  const loadLedger = useCallback(
    async function load(fresh = false, attempt = 0) {
      if (currentLoadLedger.current !== load) return;
      clearTimeout(pendingLedger.current);
      pendingLedger.current = undefined;
      const request = ++ledgerRequest.current;
      const expectedAt = lastLedger.current;
      const current = () =>
        request === ledgerRequest.current && expectedAt === lastLedger.current;
      ledgerInFlight.current = true;
      ledgerIncomplete.current = false;
      const query = `/ledger?kind=donation&page=${page}&sort=${sort}`;
      const cached = peekStaleQuery<{ rows: Entry[]; total: number }>(query);
      const cachedDocs = peekStaleQuery<{ rows: Receipt[] }>("/receipts");
      if (cached && cachedDocs) {
        setLedger(cached.value);
        setReceipts(cachedDocs.value.rows);
        setLedgerKey(`${sort}/${page}`);
      }
      setLoadingLedger(true);
      setLedgerError("");
      try {
        const reader = fresh ? readFreshQuery : readQuery;
        const [entries, documents] = await Promise.all([
          reader<{ rows: Entry[]; total: number }>(query),
          reader<{ rows: Receipt[] }>("/receipts"),
        ]);
        if (!current()) return;
        setLedger(entries);
        setLedgerKey(`${sort}/${page}`);
        setReceipts(documents.rows);
        syncedLedgerAt.current = expectedAt;
        ledgerIncomplete.current = false;
        lastSyncAt.current = Date.now();
        if (page === 1 && sort === "latest" && modeRef.current === "live") {
          writePersistedLedgerAndReceipts(entries, documents.rows);
        }
      } catch (e) {
        if (!current()) return;
        ledgerIncomplete.current = true;
        if (e instanceof Error && e.name === "AbortError") {
          if (syncedLedgerAt.current === expectedAt) {
            ledgerIncomplete.current = false;
            return;
          }
          // A write may invalidate both reads after the SSE event. Retry
          // only this view and version, without waiting for another push.
          if (attempt < ledgerRetryDelays.length) {
            pendingLedger.current = setTimeout(() => {
              pendingLedger.current = undefined;
              if (current() && syncedLedgerAt.current !== expectedAt)
                void load(true, attempt + 1);
            }, ledgerRetryDelays[attempt]);
          } else {
            setLedgerError("账本同步中断，请点击刷新账本重试。");
          }
        } else {
          setLedgerError(e instanceof Error ? e.message : "账本加载失败");
        }
      } finally {
        if (request === ledgerRequest.current) {
          ledgerInFlight.current = false;
          setLoadingLedger(false);
        }
      }
    },
    [page, sort, data?.csrf],
  );
  const inDashboard = adminPage && data?.viewer.role === "admin";
  useLayoutEffect(() => {
    if (!bootReady || inDashboard) return;
    currentLoadLedger.current = loadLedger;
    void loadLedger();
    return () => {
      currentLoadLedger.current = null;
      ledgerRequest.current++;
      clearTimeout(pendingLedger.current);
      pendingLedger.current = undefined;
      ledgerInFlight.current = false;
      syncedLedgerAt.current = null;
    };
  }, [bootReady, inDashboard, loadLedger]);
  useEffect(() => {
    localStorage.removeItem("purplepay.theme");
    localStorage.removeItem("purplepay.vessel");
    const resetLocal = () => {
      setUserTheme(null);
      setUserVessel(null);
      setSkin(null);
    };
    window.addEventListener("purplepay:appearance-reset", resetLocal);
    return () =>
      window.removeEventListener("purplepay:appearance-reset", resetLocal);
  }, []);
  useEffect(() => {
    refresh().catch((e) => {
      if (!hasDataRef.current) setFatal(e.message);
      else setBootError(e.message);
    });
  }, [refresh]);
  useEffect(() => {
    if (bootReady) return;
    const retryBootstrap = () => {
      if (document.hidden) return;
      refresh().catch((e) => {
        if (!hasDataRef.current) setFatal(e.message);
        else setBootError(e.message);
      });
    };
    document.addEventListener("visibilitychange", retryBootstrap);
    window.addEventListener("online", retryBootstrap);
    return () => {
      document.removeEventListener("visibilitychange", retryBootstrap);
      window.removeEventListener("online", retryBootstrap);
    };
  }, [bootReady, refresh]);
  const cachedServerTheme =
    localStorage.getItem("purplepay.server.theme") === "light"
      ? "light"
      : "dark";
  const effectiveTheme: "dark" | "light" =
    userTheme ??
    (data?.project.theme === "light"
      ? "light"
      : data?.project.theme === "dark"
        ? "dark"
        : cachedServerTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        "content",
        effectiveTheme === "dark" ? "#121017" : "#f8f5fa",
      );
  }, [effectiveTheme]);
  useEffect(() => {
    if (data?.project.theme === "light" || data?.project.theme === "dark") {
      localStorage.setItem("purplepay.server.theme", data.project.theme);
    }
  }, [data?.project.theme]);
  const toggleTheme = () => {
    const next = effectiveTheme === "dark" ? "light" : "dark";
    setUserTheme(next);
    localStorage.setItem("purplepay.user.theme", next);
  };
  const chooseSkin = (next: PersonalSkinId) => {
    setSkin(next);
    localStorage.setItem("purplepay.skin", next);
  };
  const chooseUserVessel = (next: VesselId | "auto") => {
    setUserVessel(next);
    localStorage.setItem("purplepay.user.vessel", next);
  };
  const resetAppearanceOverrides = () => {
    setSkin(null);
    setUserVessel(null);
    localStorage.removeItem("purplepay.skin");
    localStorage.removeItem("purplepay.user.vessel");
  };
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(""), 4500);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  useEffect(() => {
    if (dialog === "account") {
      setMyOrders(null);
      setMyOrdersError("");
      api<{ rows: Order[] }>("/me/orders")
        .then((v) => setMyOrders(v.rows))
        .catch((e) => setMyOrdersError(e.message));
    }
  }, [dialog]);
  useEffect(() => {
    if (!bootReady) return;
    const VISIBILITY_COOLDOWN_MS = 30_000;
    let active = true;
    const applyPoolUpdate = (next: Pool, sequence: number) => {
      if (!active) return;
      const selected = selectPool(next, sequence);
      if (selected.sequence !== sequence) return;
      setData((old) => (old ? { ...old, ...selected.pool } : old));
      if (modeRef.current === "live") writePersistedPoolUpdate(selected.pool);
    };
    const readPool = () => {
      const sequence = ++poolSequence.current;
      api<Pool>("/pool")
        .then((next) => applyPoolUpdate(next, sequence))
        .catch(() => {});
    };
    if (staticDemo) {
      setLive(true);
      const off = connectDemoPool((pool) =>
        applyPoolUpdate(pool, ++poolSequence.current),
      );
      const sync = (event: StorageEvent) => {
        if (event.key === "purplepay_static_demo_v1") {
          if (!event.newValue) location.reload();
          else {
            invalidateQueries();
            void refresh().catch(() => setLive(false));
          }
        }
      };
      window.addEventListener("storage", sync);
      return () => {
        active = false;
        off();
        window.removeEventListener("storage", sync);
      };
    }
    const source = new EventSource("/api/events");
    source.onmessage = (event) => {
      const next = JSON.parse(event.data) as Pool;
      setLive(true);
      applyPoolUpdate(next, ++poolSequence.current);
    };
    source.onerror = () => setLive(false);
    const visible = () => {
      if (document.hidden) return;
      if (
        !ledgerIncomplete.current &&
        Date.now() - lastSyncAt.current < VISIBILITY_COOLDOWN_MS
      ) {
        return;
      }
      readPool();
    };
    document.addEventListener("visibilitychange", visible);
    const fallback = setInterval(() => {
      if (source.readyState !== EventSource.OPEN && !document.hidden)
        readPool();
    }, 15000);
    return () => {
      active = false;
      source.close();
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [bootReady, selectPool]);
  useEffect(() => {
    if (dialog === "admin") {
      location.hash = "admin";
      setAdminPage(true);
      setDialog(null);
      window.scrollTo({ top: 0 });
    }
  }, [dialog]);
  useEffect(() => {
    if (bootReady && adminPage && data && data.viewer.role !== "admin")
      setDialog(data.mode === "demo" ? "login" : "admin-login");
  }, [bootReady, adminPage, data?.viewer.role]);
  async function signIn(role: "member" | "admin") {
    setAuthBusy(true);
    setAuthError("");
    try {
      await api("/auth/demo", "POST", { role });
      await refresh();
      setDialog(null);
      setNotice(
        role === "admin" ? "已进入管理员演示身份" : "已使用演示身份登录",
      );
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : "登录失败");
    } finally {
      setAuthBusy(false);
    }
  }
  async function adminLogin() {
    setAuthBusy(true);
    setAuthError("");
    try {
      await api("/auth/admin", "POST", { key: adminKey });
      await refresh();
      setAdminKey("");
      setDialog("admin");
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : "登录失败");
    } finally {
      setAuthBusy(false);
    }
  }
  async function logout() {
    try {
      await api("/auth/logout", "POST", {});
      await refresh();
      setDialog(null);
      setNotice("已退出登录");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "退出失败");
    }
  }
  const openDialog = (value: Dialog) => {
    if (
      !bootReady &&
      value &&
      ["login", "account", "admin-login", "admin"].includes(value)
    )
      return;
    setAuthError("");
    setDialog(value);
    setMenu(false);
  };
  const jump = (id: string) => {
    document.getElementById(id)?.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    setMenu(false);
  };
  const openReceipt = (item: Receipt) => {
    setReceipt(item);
  };
  const flight = useFlightEgg(
    Boolean(data?.project.flightEnabled) && (staticDemo || !adminPage),
    Boolean(dialog || receipt),
  );
  if (!data)
    return (
      <main className="loading-page">
        <div className="brand-symbol">
          <BrandEmblem size={24} />
        </div>
        <h1>PurplePay</h1>
        {fatal ? (
          <>
            <p role="alert">{fatal}</p>
            <button
              className="primary"
              onClick={() => refresh().catch((e) => setFatal(e.message))}
            >
              重新连接
            </button>
          </>
        ) : (
          <>
            <LoaderCircle className="spin" size={24} />
            <p>正在唤醒这一池微光…</p>
          </>
        )}
      </main>
    );
  const fluidSettings =
    staticDemo && trial?.revision === data.project.revision
      ? trial.value
      : normalizeFluidSettings(data.project);
  const effectiveVessel: VesselId | "auto" =
      userVessel ?? data.project.vessel ?? "auto",
    hasBalance = Number.isSafeInteger(data.balance),
    hasGoal = Number.isSafeInteger(data.project.goal) && data.project.goal > 0,
    [whole, fraction] = hasBalance ? money(data.balance).split(".") : ["—"],
    progress =
      hasBalance && hasGoal
        ? levelRatio(data.balance, data.project.goal) * 100
        : 0,
    progressText = hasBalance && hasGoal ? `${progress.toFixed(1)}%` : "—",
    previewBalance = previewGoal
      ? (previewGoal * previewFill) / 100
      : hasBalance
        ? data.balance
        : 0,
    vessel = chooseVessel(
      previewGoal || data.project.goal,
      previewBalance,
      effectiveVessel,
    ),
    currentSkin =
      skin ?? skins.find((s) => s.id === data.project.skin)?.id ?? "orchid";
  return (
    <div
      className={`experience-shell ${flight.phase !== "idle" ? "is-flight-active" : ""} ${flight.phase === "maneuver" ? "is-maneuver" : ""} ${flight.revealed ? "is-revealed" : ""}`}
      style={{ "--page-scroll": `${flight.scroll}px` } as CSSProperties}
    >
      <div
        className="normal-page"
        inert={flight.phase !== "idle"}
        aria-hidden={flight.revealed}
      >
        {staticDemo && (
          <aside className="demo-strip" aria-label="在线交互演示">
            <span>
              <i />
              在线交互演示 <em>· 数据保存在本地浏览器</em>
            </span>
            {!adminPage && (
              <button
                className="fluid-toggle"
                aria-expanded={panelOpen}
                aria-controls="fluid-panel"
                onClick={() => setPanelOpen((open) => !open)}
              >
                <Droplets size={15} /> 流体体验面板
                <span aria-hidden="true">{panelOpen ? "−" : "+"}</span>
              </button>
            )}
            <button
              disabled={authBusy}
              onClick={async () => {
                if (data.viewer.role !== "admin") {
                  await signIn("admin");
                }
                location.hash = "admin";
                setAdminPage(true);
                window.scrollTo(0, 0);
              }}
            >
              <ShieldCheck size={14} />
              {data.viewer.role === "admin"
                ? "演示管理后台"
                : "一键切演示管理员"}
            </button>
            <button
              onClick={async () => {
                if (
                  window.confirm(
                    "重置演示数据？本浏览器的演示账号、记录和外观设置将清空。",
                  )
                )
                  (await import("./demo/mockServer")).resetDemo();
              }}
            >
              <RotateCcw size={13} />
              重置演示数据
            </button>
          </aside>
        )}
        {staticDemo && panelOpen && !adminPage && (
          <FluidPanel
            settings={fluidSettings}
            onChange={(value) =>
              setTrial({ revision: data.project.revision, value })
            }
            onReset={() => setTrial(null)}
            onShake={() => setShake((n) => n + 1)}
            onInject={(received) => {
              onImpact(received);
              void currentLoadLedger.current?.(true);
            }}
          />
        )}
        <a className="skip-link" href="#main">
          跳到主要内容
        </a>

        {adminPage && data.viewer.role === "admin" ? (
          <ChunkErrorBoundary>
            <Suspense
              fallback={
                <main className="loading-page">
                  <LoaderCircle className="spin" />
                </main>
              }
            >
              <Dashboard
                data={data}
                theme={effectiveTheme}
                onTheme={toggleTheme}
                onBack={() => {
                  location.hash = "";
                  setAdminPage(false);
                  window.scrollTo({ top: 0 });
                }}
                onChanged={async () => {
                  await refresh();
                  await loadLedger();
                }}
                onReceipt={openReceipt}
              />
            </Suspense>
          </ChunkErrorBoundary>
        ) : (
          <>
            <header className="site-header">
              <a className="brand" href="#" aria-label="PurplePay 首页">
                <span className="brand-symbol">
                  <BrandEmblem size={38} />
                </span>
                <span>PurplePay</span>
              </a>
              <nav
                className={menu ? "header-nav open" : "header-nav"}
                aria-label="主导航"
              >
                <button
                  className="active"
                  onClick={() => {
                    window.scrollTo({ top: 0, behavior: "auto" });
                    setMenu(false);
                  }}
                >
                  共建计划
                </button>
                <button
                  className="support-jump"
                  onClick={() => jump("support")}
                >
                  支持项目
                </button>
                <button onClick={() => jump("ledger")}>透明账本</button>
                <button onClick={() => openDialog("about")}>
                  项目说明 <ArrowUpRight size={13} />
                </button>
              </nav>
              <div className="header-actions">
                {!staticDemo && data.mode === "demo" && (
                  <span className="demo-badge">
                    <span />
                    演示数据
                  </span>
                )}
                <button
                  className="icon-button theme-toggle"
                  aria-label={
                    effectiveTheme === "dark" ? "切换浅色主题" : "切换深色主题"
                  }
                  onClick={toggleTheme}
                >
                  {effectiveTheme === "dark" ? (
                    <Sun size={18} />
                  ) : (
                    <Moon size={18} />
                  )}
                </button>
                <button
                  className="login-button"
                  aria-label={
                    data.viewer.authenticated
                      ? data.viewer.name
                      : data.authMode === "forum"
                        ? "论坛登录"
                        : data.allowRegistration
                          ? "登录 / 注册"
                          : "登录"
                  }
                  disabled={!bootReady}
                  onClick={() =>
                    openDialog(data.viewer.authenticated ? "account" : "login")
                  }
                >
                  {data.viewer.authenticated ? (
                    <Avatar
                      name={data.viewer.name}
                      src={data.viewer.avatarUrl}
                    />
                  ) : (
                    <UsersRound size={16} />
                  )}
                  <span>
                    {data.viewer.authenticated
                      ? data.viewer.name
                      : data.authMode === "forum"
                        ? "论坛登录"
                        : data.allowRegistration
                          ? "登录 / 注册"
                          : "登录"}
                  </span>
                  {!data.viewer.authenticated && <ArrowUpRight size={14} />}
                </button>
                <button
                  className="icon-button mobile-menu"
                  aria-label={menu ? "收起导航" : "展开导航"}
                  aria-expanded={menu}
                  onClick={() => setMenu(!menu)}
                >
                  {menu ? <X size={20} /> : <Menu size={20} />}
                </button>
              </div>
            </header>
            {!bootReady && bootError && (
              <div className="project-notice" role="status">
                当前展示本地缓存数据，实时连接未就绪（{bootError}）。{" "}
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    refresh().catch((e) => setBootError(e.message))
                  }
                >
                  重新连接
                </button>
              </div>
            )}
            {data.project.notice && (
              <div className="project-notice">{data.project.notice}</div>
            )}
            <main id="main">
              <section className="hero" aria-labelledby="hero-title">
                <div className="hero-story">
                  <div className="project-eyebrow">
                    <span className="eyebrow-line" />
                    {data.project.name}
                  </div>
                  <h1 id="hero-title">
                    {data.project.title === "让冒险，继续发生。" ? (
                      <>
                        让冒险，
                        <br />
                        <span>继续发生。</span>
                      </>
                    ) : (
                      data.project.title
                    )}
                  </h1>
                  {data.project.intro && (
                    <p className="hero-description">{data.project.intro}</p>
                  )}
                  <div className="balance-block">
                    <span className="balance-label">
                      资金池余额{" "}
                      <span className="live-indicator">
                        <span className="status-dot" />
                        {!bootReady
                          ? "本地缓存"
                          : live
                            ? "实时同步"
                            : "正在重连"}
                      </span>
                    </span>
                    <div
                      className="balance-value"
                      data-long={data.balance >= 100000000}
                    >
                      <span>¥</span>
                      {whole}
                      {fraction && <small>.{fraction}</small>}
                    </div>
                    <div className="goal-line">
                      <span>
                        本期目标{" "}
                        <b>
                          ¥
                          {hasGoal
                            ? money(
                                data.project.goal,
                                data.project.goal % 100 ? 2 : 0,
                              )
                            : "—"}
                        </b>
                      </span>
                      <strong>{progressText}</strong>
                    </div>
                    <div
                      className="progress-track"
                      role="progressbar"
                      aria-label="众筹目标完成度"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.min(100, progress)}
                      aria-valuetext={`已汇聚 ${progressText}`}
                    >
                      <span style={{ width: `${Math.min(progress, 100)}%` }} />
                    </div>
                  </div>
                  <div className="contribution-count">
                    <UsersRound size={16} /> 已收到{" "}
                    <b>
                      {isCount(data.contributions)
                        ? data.contributions.toLocaleString("zh-CN")
                        : "—"}
                    </b>{" "}
                    笔支持
                    <button
                      className="ledger-jump"
                      onClick={() => jump("ledger")}
                    >
                      查看账本 <ArrowRight size={14} />
                    </button>
                    <button
                      className="support-jump"
                      onClick={() => jump("support")}
                    >
                      支持项目 <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
                <div className="hero-vessel">
                  <Vessel
                    onAppearance={() => openDialog("appearance")}
                    balance={data.balance}
                    goal={data.project.goal}
                    skinId={currentSkin}
                    vesselStyle={effectiveVessel}
                    impulse={impulse}
                    receipts={receipts}
                    onReceipt={openReceipt}
                    paused={flight.revealed || dialog === "appearance"}
                    impact={impact}
                    shake={shake}
                    fluidSettings={fluidSettings}
                  />
                </div>
                <Payment
                  data={data}
                  sessionReady={bootReady}
                  onLogin={() => openDialog("login")}
                  onImpact={(received) => {
                    onImpact(received);
                    void refresh();
                    void currentLoadLedger.current?.(true);
                  }}
                  onNotice={setNotice}
                />
              </section>
              <section
                className="ledger-section"
                id="ledger"
                aria-labelledby="ledger-title"
              >
                <aside className="fund-overview" aria-label="资金汇总">
                  <div className="section-heading">
                    <h2 id="ledger-title">透明账本</h2>
                    <span className="ledger-updated">
                      <Activity size={15} />
                      {!bootReady
                        ? "本地缓存"
                        : ledgerError
                          ? "同步失败"
                          : loadingLedger
                            ? "同步中"
                            : live
                              ? "实时更新"
                              : "重新连接中"}
                    </span>
                  </div>
                  <div className="overview-number">
                    <span>
                      <ArrowDownLeft size={17} />
                      累计汇入
                    </span>
                    <strong>¥{money(data.raised)}</strong>
                  </div>
                  <div className="overview-number">
                    <span>
                      <ArrowUpRight size={17} />
                      累计支出
                    </span>
                    <strong>¥{money(data.withdrawn)}</strong>
                  </div>
                  <button
                    className="overview-transparency"
                    onClick={() => {
                      setLedgerView("receipts");
                      jump("ledger");
                    }}
                  >
                    <ShieldCheck size={18} />
                    查看支出凭证
                    <ArrowRight size={16} />
                  </button>
                </aside>
                <div className="ledger-layout">
                  <div className="ledger-panel">
                    <div className="ledger-toolbar">
                      <div
                        className="ledger-tabs"
                        role="group"
                        aria-label="账本筛选"
                      >
                        <button
                          aria-pressed={
                            ledgerView === "donations" && sort === "latest"
                          }
                          className={
                            ledgerView === "donations" && sort === "latest"
                              ? "active"
                              : ""
                          }
                          onClick={() => {
                            setLedgerView("donations");
                            setSort("latest");
                            setPage(1);
                          }}
                        >
                          最新动态
                        </button>
                        <button
                          aria-pressed={
                            ledgerView === "donations" && sort === "cumulative"
                          }
                          className={
                            ledgerView === "donations" && sort === "cumulative"
                              ? "active"
                              : ""
                          }
                          onClick={() => {
                            setLedgerView("donations");
                            setSort("cumulative");
                            setPage(1);
                          }}
                        >
                          累计排名
                        </button>
                        <button
                          className={`receipt-toggle-btn ${ledgerView === "receipts" ? "active" : ""}`}
                          aria-pressed={ledgerView === "receipts"}
                          onClick={() => setLedgerView("receipts")}
                        >
                          支出凭证
                          {receipts.length > 0 && (
                            <span>{receipts.length}</span>
                          )}
                        </button>
                      </div>
                      <button
                        className="icon-button"
                        aria-label="刷新账本"
                        title="刷新账本"
                        onClick={() => void loadLedger(true)}
                        disabled={!bootReady || loadingLedger}
                      >
                        <RefreshCw
                          size={16}
                          className={loadingLedger ? "spin" : ""}
                        />
                      </button>
                    </div>
                    <ErrorMessage message={ledgerError} />
                    {ledgerView === "receipts" ? (
                      <div
                        className="receipts-list query-surface"
                        aria-busy={loadingLedger}
                        role="region"
                        aria-label="取用凭证"
                      >
                        <div className="receipt-list-header">
                          <span>取用项目 / 公示凭证</span>
                          <span>取用金额</span>
                        </div>
                        {receipts.length ? (
                          receipts.map((item) => (
                            <button
                              className="receipt-row"
                              key={item.id}
                              onClick={() => openReceipt(item)}
                            >
                              <span className="receipt-crystal">
                                <Snowflake size={23} />
                              </span>
                              <span className="receipt-copy">
                                <strong>{item.title}</strong>
                                <span>
                                  {displayDate(item.created)} <i />{" "}
                                  {item.category}
                                  <i /> 已公示
                                </span>
                              </span>
                              <span className="receipt-right">
                                <strong>− ¥{money(item.amount)}</strong>
                                <small>
                                  {staticDemo || data.viewer.authenticated
                                    ? "查看凭证"
                                    : "查看支出"}
                                  <ChevronRight size={13} />
                                </small>
                              </span>
                            </button>
                          ))
                        ) : (
                          <div className="empty-state">
                            <Snowflake size={30} />
                            <h3>每一笔取用都会在这里留下记录</h3>
                            <p>目前还没有取用资金。</p>
                          </div>
                        )}
                      </div>
                    ) : ledgerKey !== `${sort}/${page}` ? (
                      <div
                        className="ledger-loading query-skeleton"
                        role="status"
                      >
                        {ledgerError ? (
                          "暂时无法读取记录，请刷新重试"
                        ) : (
                          <>
                            <LoaderCircle
                              size={22}
                              className="spin query-spinner"
                            />{" "}
                            正在整理记录…
                            <div
                              className="query-skeleton-rows"
                              aria-hidden="true"
                            >
                              {Array.from({ length: 6 }, (_, i) => (
                                <div className="query-skeleton-row" key={i}>
                                  <i />
                                  <i />
                                  <i />
                                </div>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    ) : (
                      <div
                        className="entries-list query-surface"
                        key={ledgerKey}
                        aria-busy={loadingLedger}
                        role="region"
                        aria-label="捐赠流水"
                      >
                        <div className="entry-header">
                          <span>
                            {sort === "cumulative"
                              ? "排名 / 记名"
                              : "记名 / 留言"}
                          </span>
                          <span>
                            {sort === "cumulative" ? "最近支持" : "时间"}
                          </span>
                          <span>
                            {sort === "cumulative" ? "累计金额" : "金额"}
                          </span>
                        </div>
                        {ledger.rows.map((entry, i) => {
                          const created = isTimestamp(entry.created)
                            ? new Date(entry.created)
                            : null;
                          const rank = (page - 1) * 10 + i + 1;
                          const isTopThree =
                            sort === "cumulative" && page === 1 && i < 3;
                          return (
                            <div
                              className={`entry-row ${isTopThree ? `is-top-rank rank-${rank}` : ""}`}
                              key={entry.id}
                            >
                              <div className="entry-person">
                                {sort === "cumulative" &&
                                  (isTopThree ? (
                                    <span
                                      className={`donor-rank donor-rank-medal medal-${rank}`}
                                      aria-label={`第 ${rank} 名`}
                                    >
                                      <Trophy size={15} aria-hidden="true" />
                                      <b>{rank}</b>
                                    </span>
                                  ) : (
                                    <span className="donor-rank">{rank}</span>
                                  ))}
                                <Avatar
                                  name={entry.name}
                                  anonymous={Boolean(entry.anonymous)}
                                  index={i}
                                  src={entry.avatarUrl}
                                />
                                <div>
                                  <strong>{entry.name}</strong>
                                  <p>
                                    {sort === "cumulative"
                                      ? entry.anonymous
                                        ? "匿名 · 单笔"
                                        : `${entry.count !== undefined && isCount(entry.count) ? entry.count : "—"} 笔支持`
                                      : entry.note || ""}
                                  </p>
                                </div>
                              </div>
                              <time
                                className="entry-time"
                                dateTime={created?.toISOString()}
                                title={created?.toLocaleString("zh-CN")}
                              >
                                {created ? ago(entry.created) : "时间未知"}
                              </time>
                              <strong
                                className={
                                  entry.amount > 0
                                    ? "entry-amount positive"
                                    : "entry-amount"
                                }
                              >
                                {entry.amount > 0 ? "+" : "−"} ¥
                                {money(Math.abs(entry.amount))}
                              </strong>
                            </div>
                          );
                        })}
                        {ledger.rows.length === 0 && !loadingLedger && (
                          <div className="empty-state">
                            <Droplets size={30} />
                            <h3>暂无记录</h3>
                          </div>
                        )}
                      </div>
                    )}
                    {ledgerView === "donations" &&
                      ledgerKey === `${sort}/${page}` && (
                        <div className="ledger-footer">
                          <span>
                            <small>
                              共 {ledger.total}{" "}
                              {sort === "cumulative" ? "位记名" : "条记录"}
                            </small>
                          </span>
                          <div className="pagination">
                            <button
                              className="icon-button"
                              disabled={page === 1}
                              aria-label="上一页"
                              onClick={() => setPage(page - 1)}
                            >
                              <ChevronLeft size={16} />
                            </button>
                            <span>
                              {page} /{" "}
                              {Math.max(1, Math.ceil(ledger.total / 10))}
                            </span>
                            <button
                              className="icon-button"
                              disabled={page * 10 >= ledger.total}
                              aria-label="下一页"
                              onClick={() => setPage(page + 1)}
                            >
                              <ChevronRight size={16} />
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                </div>
              </section>
            </main>
            <footer className="site-footer">
              <a href="#" className="footer-brand">
                <BrandEmblem size={17} />
                <strong>PurplePay</strong>
              </a>
              <div>
                <button onClick={() => openDialog("about")}>共建约定</button>
                {data.forumUrl ? (
                  <a href={data.forumUrl} target="_blank" rel="noreferrer">
                    项目论坛 <ExternalLink size={12} />
                  </a>
                ) : (
                  <button
                    onClick={() =>
                      openDialog(
                        data.viewer.authenticated ? "account" : "login",
                      )
                    }
                  >
                    {data.viewer.authenticated ? "我的账号" : "账号登录"}{" "}
                    <ArrowUpRight size={12} />
                  </button>
                )}
                {(data.viewer.forumAdmin || data.viewer.role === "admin") && (
                  <button
                    onClick={() =>
                      openDialog(
                        data.viewer.role === "admin" ? "admin" : "admin-login",
                      )
                    }
                  >
                    <Settings2 size={13} />
                    项目管理
                  </button>
                )}
              </div>
            </footer>
          </>
        )}
        {notice && (
          <div className="toast" role="status">
            <CheckCircle2 size={18} />
            {notice}
            <button aria-label="关闭提示" onClick={() => setNotice("")}>
              <X size={14} />
            </button>
          </div>
        )}
        {dialog === "login" && (
          <Modal
            title="PurplePay"
            subtitle={
              staticDemo
                ? "仅供本地演示，请使用虚构邮箱和测试密码。"
                : "登录后，支持金额按账号累计。"
            }
            onClose={() => setDialog(null)}
          >
            {data.authMode !== "forum" ? (
              <LocalAuth
                data={data}
                onLogin={async () => {
                  await refresh();
                  setDialog(null);
                  setNotice("已登录，支持记录已同步。");
                }}
              />
            ) : (
              <div className="login-illustration">
                <UsersRound size={38} />
                <span className="login-orbit" />
              </div>
            )}
            {!staticDemo && data.mode === "demo" ? (
              <>
                <p className="modal-copy">选择演示身份</p>
                <button
                  className="primary full-width"
                  disabled={authBusy}
                  onClick={() => signIn("member")}
                >
                  {authBusy ? (
                    <LoaderCircle className="spin" size={17} />
                  ) : (
                    <UsersRound size={17} />
                  )}
                  以「月光下的旅人」进入
                  <ArrowRight size={17} />
                </button>
                <button
                  className="secondary full-width"
                  disabled={authBusy}
                  onClick={() => signIn("admin")}
                >
                  <Settings2 size={17} />
                  体验项目管理员
                </button>
              </>
            ) : null}
            {!staticDemo && data.forumReady ? (
              <a href="/api/auth/forum/start" className="primary full-width">
                <UsersRound size={18} />
                前往论坛登录
                <ArrowUpRight size={16} />
              </a>
            ) : data.authMode === "forum" && data.mode !== "demo" ? (
              <div className="inline-notice">
                <ClockIcon />
                <p>
                  论坛账号互通正在准备中。
                  <br />
                  你现在可以使用匿名身份支持项目。
                </p>
              </div>
            ) : null}
            <ErrorMessage message={authError} />
            <p className="modal-footnote">
              <LockKeyhole size={13} />
              匿名支持也会获得独立的支持者编号。
            </p>
          </Modal>
        )}
        {dialog === "admin-login" && (
          <Modal
            title="PurplePay"
            subtitle="使用项目管理密钥登录管理后台。"
            onClose={() => setDialog(null)}
          >
            <form
              className="admin-form"
              onSubmit={(e) => {
                e.preventDefault();
                void adminLogin();
              }}
            >
              <label>
                管理密钥
                <input
                  type="password"
                  autoComplete="current-password"
                  value={adminKey}
                  onChange={(e) => setAdminKey(e.target.value)}
                  required
                />
              </label>
              <ErrorMessage message={authError} />
              <button className="primary" disabled={authBusy}>
                {authBusy ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <LockKeyhole size={17} />
                )}
                登录项目管理
              </button>
            </form>
          </Modal>
        )}
        {dialog === "appearance" && (
          <Modal
            title="容器外观"
            onClose={() => {
              setDialog(null);
              setPreviewGoal(null);
            }}
            wide
          >
            <div className="appearance-content">
              <div className="appearance-preview">
                <Vessel
                  balance={previewBalance}
                  goal={previewGoal || data.project.goal}
                  skinId={currentSkin}
                  vesselStyle={effectiveVessel}
                  impulse={0}
                  fluidSettings={fluidSettings}
                  receipts={receipts}
                  onReceipt={openReceipt}
                />
                <span className="preview-label">
                  <strong>{vessel.name}</strong>
                  <span>{vessel.caption}</span>
                  <small>
                    {previewGoal ? "预览" : "当前水位"}{" "}
                    {previewGoal ? `${previewFill}%` : progressText}
                  </small>
                </span>
              </div>
              <div className="appearance-controls">
                <div className="vessel-option-heading">
                  <span className="tiny-label">液体皮肤</span>
                  {(skin !== null || userVessel !== null) && (
                    <button
                      type="button"
                      className="text-button appearance-reset-button"
                      onClick={resetAppearanceOverrides}
                    >
                      <RotateCcw size={12} />
                      恢复项目默认
                    </button>
                  )}
                </div>
                <div className="skin-options">
                  {personalSkins.map((item) => (
                    <button
                      key={item.id}
                      className={currentSkin === item.id ? "active" : ""}
                      aria-pressed={currentSkin === item.id}
                      onClick={() => chooseSkin(item.id)}
                    >
                      <span
                        className={`skin-orb ${item.animated ? "skin-orb-spectrum" : ""}`}
                        data-skin={item.id}
                        style={
                          {
                            "--orb-color": item.color,
                            "--orb-deep": item.deep,
                            "--orb-light": item.light,
                          } as React.CSSProperties
                        }
                      />
                      <span>
                        <strong>{item.name}</strong>
                        <small>{item.description}</small>
                      </span>
                      {currentSkin === item.id && <Check size={17} />}
                    </button>
                  ))}
                </div>
                <div className="vessel-option-heading">
                  <span className="tiny-label">容器造型</span>
                  <small>仅在本机保存</small>
                </div>
                <div className="vessel-options">
                  <button
                    className={effectiveVessel === "auto" ? "active" : ""}
                    aria-pressed={effectiveVessel === "auto"}
                    onClick={() => chooseUserVessel("auto")}
                  >
                    <Scaling size={34} aria-hidden="true" />
                    <strong>随目标生长</strong>
                  </button>
                  {vessels.map((v) => (
                    <button
                      key={v.id}
                      className={effectiveVessel === v.id ? "active" : ""}
                      aria-pressed={effectiveVessel === v.id}
                      aria-label={`使用${v.name}`}
                      title={v.caption}
                      onClick={() => chooseUserVessel(v.id)}
                    >
                      <svg viewBox="0 0 500 520" aria-hidden="true">
                        {v.supports?.map((d, i) => (
                          <path key={`support-${i}`} d={d.path} />
                        ))}
                        {v.backGlass?.map((d, i) => (
                          <path key={i} d={d.path} />
                        ))}
                        <path d={v.shell?.path || v.path} />
                        {v.frontGlass?.map((d, i) => (
                          <path key={i} d={d.path} />
                        ))}
                        {"lip" in v && v.lip ? (
                          <path d={v.lip} fill="none" />
                        ) : (
                          v.rim && <ellipse {...v.rim} fill="none" />
                        )}
                      </svg>
                      <strong>{v.name}</strong>
                    </button>
                  ))}
                </div>
                {!previewGoal && hasGoal && (
                  <button
                    className="text-button preview-level-button"
                    onClick={() => setPreviewGoal(data.project.goal)}
                  >
                    试调水位 <ArrowRight size={13} />
                  </button>
                )}
                {previewGoal && (
                  <div className="preview-slider">
                    <label htmlFor="preview-fill">
                      预览水位 <b>{previewFill}%</b>
                    </label>
                    <input
                      id="preview-fill"
                      type="range"
                      min="0"
                      max="130"
                      value={previewFill}
                      onChange={(e) => setPreviewFill(Number(e.target.value))}
                    />
                    <button
                      className="text-button"
                      onClick={() => setPreviewGoal(null)}
                    >
                      回到当前资金池
                    </button>
                  </div>
                )}
              </div>
            </div>
          </Modal>
        )}
        {dialog === "about" && (
          <Modal title="项目说明" onClose={() => setDialog(null)} wide>
            <div className="about-body">
              {!data.project.about && <h3>{data.project.name}</h3>}
              {data.project.about && (
                <ChunkErrorBoundary>
                  <Suspense
                    fallback={<LoaderCircle className="spin" size={18} />}
                  >
                    <Markdown text={data.project.about} />
                  </Suspense>
                </ChunkErrorBoundary>
              )}
              <p>
                自愿支持，到账入池。支出凭证登录后可查。{" "}
                <a
                  href={import.meta.env.BASE_URL + "THIRD_PARTY_LICENSES.txt"}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  第三方许可
                </a>
              </p>
              <button
                className="primary full-width"
                onClick={() => {
                  setDialog(null);
                  jump("support");
                }}
              >
                支持项目 <ArrowRight size={17} />
              </button>
            </div>
          </Modal>
        )}
        {dialog === "account" && (
          <Modal
            title={data.viewer.name}

            onClose={() => setDialog(null)}
          >
            <div className="account-actions">
              {data.viewer.role === "admin" && (
                <button
                  className="text-button"
                  onClick={() => openDialog("admin")}
                >
                  <Settings2 size={15} />
                  项目管理
                </button>
              )}
              <button className="text-button" onClick={logout}>
                <LogOut size={15} />
                退出登录
              </button>
            </div>
            {data.viewer.authType === "local" && (
              <ProfileEditor
                onChanged={async () => {
                  await refresh();
                  await loadLedger(true);
                }}
              />
            )}
            <h3 className="account-subheading">
              <History size={16} />
              我的支持记录
            </h3>
            <ErrorMessage message={myOrdersError} />
            {myOrders === null && !myOrdersError ? (
              <div className="empty-state">
                <LoaderCircle className="spin" />
              </div>
            ) : !myOrders?.length ? (
              <div className="empty-state">
                <Droplets size={30} />
                <p>你还没有以这个身份留下心意。</p>
                <button
                  className="text-button"
                  onClick={() => {
                    setDialog(null);
                    jump("support");
                  }}
                >
                  去注入第一滴微光 <ArrowRight size={14} />
                </button>
              </div>
            ) : (
              <div className="my-orders">
                {myOrders.map((o) => (
                  <div key={o.id}>
                    <span>
                      <strong>¥{money(o.received || o.payable)}</strong>
                      <small>
                        {displayDate(o.created)} · {o.note || "一份心意"}
                      </small>
                    </span>
                    <span className={`order-status ${o.status}`}>
                      {
                        {
                          confirmed: "已汇入",
                          pending: "待付款",
                          creating: "准备中",
                          expired: "已过期",
                          review: "核查中",
                        }[o.status]
                      }
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Modal>
        )}
        {receipt && (
          <Modal
            title={receipt.title}
            subtitle={`${displayDate(receipt.created)} · ${receipt.category} · ${receipt.actor}`}
            onClose={() => setReceipt(null)}
            wide
          >
            <div className="receipt-detail">
              <div className="receipt-detail-summary">
                <span className="receipt-crystal">
                  <Snowflake size={26} />
                </span>
                <div>
                  <span>已公示的取用金额</span>
                  <strong>¥{money(receipt.amount)}</strong>
                </div>
                <span className="verified-pill">
                  <ShieldCheck size={13} />
                  凭证已归档
                </span>
              </div>
              <p>{receipt.description}</p>
              <p className="receipt-reference">凭证编号：{receipt.id}</p>
              {!staticDemo && !data.viewer.authenticated ? (
                <div className="receipt-login-gate">
                  <LockKeyhole size={25} />
                  <p>登录后可查看原始凭证。</p>
                  <button
                    className="secondary"
                    onClick={() => {
                      setReceipt(null);
                      openDialog("login");
                    }}
                  >
                    登录后查看凭证 <ArrowRight size={16} />
                  </button>
                </div>
              ) : (
                <>
                  {receipt.mime.startsWith("image/") ? (
                    <img
                      className="receipt-image"
                      src={
                        staticDemo
                          ? receipt.fileUrl
                          : `/api/receipts/${receipt.id}/file`
                      }
                      alt={`${receipt.title}的取用凭证`}
                    />
                  ) : (
                    <div className="pdf-receipt">
                      <FileText size={48} />
                      <strong>{receipt.filename}</strong>
                      <p>PDF 凭证在独立页面查看</p>
                    </div>
                  )}
                  <a
                    className="secondary full-width"
                    download={staticDemo ? receipt.filename : undefined}
                    href={
                      staticDemo
                        ? receipt.fileUrl
                        : `/api/receipts/${receipt.id}/file`
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink size={16} />
                    {staticDemo ? "下载示例凭证" : "打开完整凭证"}
                  </a>
                </>
              )}
            </div>
          </Modal>
        )}
      </div>
      <FlightExperience egg={flight} />
    </div>
  );
}
function ClockIcon() {
  return <CircleHelp size={23} />;
}
