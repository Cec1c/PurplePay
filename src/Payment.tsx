import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  Clock3,
  Droplets,
  ExternalLink,
  Heart,
  LoaderCircle,
  QrCode,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api, staticDemo, ApiError, cents, money } from "./api";
import type { Bootstrap, Order } from "./types";
import { Avatar, ErrorMessage, Modal } from "./ui";
import { psmHint } from "../shared/psm";
import {
  paymentNoticeDefaults,
  paymentNoticeDelayMs,
} from "../shared/paymentNotice";

// Each checkout or manual query gets a new token, even for the same order.
// A create request binds its server ID only after the request key matches.
type OrderRequest = { id: string | null };
const orderIdPattern = /^[a-f0-9-]{36}$/;
const provisionalCaption = "所选金额，待确认尾差";

function updateReturnOrder(id?: string) {
  const url = new URL(location.href);
  if (!url.searchParams.has("order")) return;
  if (id) url.searchParams.set("order", id);
  else url.searchParams.delete("order");
  history.replaceState(history.state, "", url);
}

export function Payment({
  data,
  sessionReady = true,
  onLogin,
  onImpact,
  onNotice,
}: {
  data: Bootstrap;
  sessionReady?: boolean;
  onLogin: () => void;
  onImpact: (amount: number) => void;
  onNotice: (message: string) => void;
}) {
  const [selected, setSelected] = useState(50),
    [custom, setCustom] = useState(""),
    [note, setNote] = useState("");
  const [order, setOrder] = useState<Order | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [now, setNow] = useState(Date.now()),
    [arriving, setArriving] = useState(false),
    [qrFailed, setQrFailed] = useState(false);
  const [noticeStarted, setNoticeStarted] = useState<number | null>(null);
  const [noticeRemaining, setNoticeRemaining] = useState(3);
  const [noticeRead, setNoticeRead] = useState(false);
  const noticeAction = useRef<"create" | "resume">("create");
  function showPaymentNotice(action: "create" | "resume") {
    noticeAction.current = action;
    setNoticeRemaining(3);
    setNoticeStarted(Date.now());
  }
  useEffect(() => {
    if (noticeStarted === null) return;
    const tick = () =>
      setNoticeRemaining(
        Math.max(
          0,
          Math.ceil((noticeStarted + paymentNoticeDelayMs - Date.now()) / 1000),
        ),
      );
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [noticeStarted]);
  const requestKey = useRef(crypto.randomUUID()),
    qrRef = useRef<HTMLDivElement>(null),
    currentRequest = useRef<OrderRequest | null>(null),
    arrivalTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const contribution = custom !== "" ? cents(custom) : selected * 100;
  function beginRequest(id: string | null) {
    const request = { id };
    currentRequest.current = request;
    return request;
  }
  function owns(request: OrderRequest, id: string | null) {
    return currentRequest.current === request && request.id === id;
  }
  function clearPending(id: string) {
    if (localStorage.getItem("purplepay.pending") === id)
      localStorage.removeItem("purplepay.pending");
  }
  function editSelection() {
    currentRequest.current = null;
    requestKey.current = crypto.randomUUID();
  }
  function receive(request: OrderRequest, next: Order) {
    if (!owns(request, next.id)) return;
    if (next.status !== "confirmed") {
      setOrder(next);
    } else {
      // Retire every outstanding read before starting the arrival animation.
      const arrival = beginRequest(next.id);
      if (!order) setOrder(next);
      setNoticeStarted(null);
      setArriving(true);
      const source = qrRef.current?.getBoundingClientRect(),
        destination = document
          .querySelector("[data-pool-target]")
          ?.getBoundingClientRect();
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (source && destination && !reduced) {
        for (let i = 0; i < 18; i++) {
          const dot = document.createElement("i");
          dot.className = "travel-drop";
          const x = source.left + source.width / 2 + ((i % 5) - 2) * 23,
            y = source.top + source.height / 2 + (Math.floor(i / 5) - 2) * 23;
          dot.style.left = `${x + scrollX}px`;
          dot.style.top = `${y + scrollY}px`;
          document.body.appendChild(dot);
          const dx = destination.left + destination.width / 2 - x - 5,
            dy = destination.top - y - 6;
          const animation = dot.animate(
            [
              {
                transform: "translate(0,0) scale(.4)",
                opacity: 0,
                borderRadius: "2px",
              },
              {
                offset: 0.15,
                transform: "translate(0,-15px) scale(1)",
                opacity: 1,
              },
              {
                offset: 0.6,
                transform: `translate(${dx * 0.5}px,${Math.min(dy, -100) - 85}px) scale(.65)`,
                opacity: 0.95,
                borderRadius: "50%",
              },
              {
                transform: `translate(${dx}px,${dy}px) scale(.3)`,
                opacity: 0,
                borderRadius: "50%",
              },
            ],
            {
              duration: 1100,
              delay: i * 20,
              easing: "cubic-bezier(.36,.05,.5,1)",
              fill: "both",
            },
          );
          animation.onfinish = () => dot.remove();
        }
        if (destination.top < 0 || destination.bottom > innerHeight)
          document
            .querySelector(".hero-vessel")
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      arrivalTimer.current = setTimeout(
        () => {
          if (!owns(arrival, next.id)) return;
          onImpact(next.received);
          setArriving(false);
          setOrder(next);
          onNotice(`你的 ¥${money(next.received)} 已汇入资金池`);
        },
        reduced ? 0 : 1450,
      );
      setBusy(false);
      clearPending(next.id);
    }
  }
  // A newly visible checkout may replace a form further down a small screen.
  const checkout = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!order || noticeStarted !== null || order.status === "confirmed")
      return;
    const panel = checkout.current;
    if (!panel) return;
    const box = panel.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight)
      panel.scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
  }, [order?.id, noticeStarted]);

  useLayoutEffect(() => {
    if (!sessionReady) return;
    const id =
      new URLSearchParams(location.search).get("order") ||
      localStorage.getItem("purplepay.pending");
    if (id && orderIdPattern.test(id)) {
      const request = beginRequest(id);
      api<Order>(`/orders/${id}`)
        .then((row) => {
          if (!owns(request, id) || row.id !== id) return;
          setOrder(row);
          if (row.status === "pending" || row.status === "creating")
            showPaymentNotice("resume");
          else clearPending(id);
        })
        .catch((e) => {
          if (!owns(request, id)) return;
          if (e instanceof ApiError && e.status === 404) clearPending(id);
          else setError("订单恢复失败，请刷新页面重试。");
        });
    }
    return () => {
      currentRequest.current = null;
      clearTimeout(arrivalTimer.current);
    };
  }, [sessionReady]);
  useEffect(() => {
    if (order?.status !== "pending") return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [order?.id, order?.status]);
  useEffect(() => {
    if (
      !order ||
      busy ||
      arriving ||
      !["pending", "creating"].includes(order.status)
    )
      return;
    const { id, status } = order;
    const request = currentRequest.current;
    if (!request || request.id !== id) return;
    let active = true,
      retryCount = 0,
      timer: ReturnType<typeof setTimeout>;
    const current = () => active && owns(request, id);
    const poll = async () => {
      if (!current()) return;
      if (document.hidden) {
        timer = setTimeout(poll, 4000);
        return;
      }
      try {
        const next = await api<Order>(`/orders/${id}`, "GET");
        if (!current()) return;
        if (next.id !== id) throw new Error("订单编号不匹配，请重新查单。");
        setError("");
        receive(request, next);
        if (next.status !== status) return;
        if (++retryCount % 3 === 0 && data.mode !== "demo") {
          const refreshed = await api<Order>(
            `/orders/${id}/refresh`,
            "POST",
            {},
          );
          if (!current()) return;
          if (refreshed.id !== id)
            throw new Error("订单编号不匹配，请重新查单。");
          receive(request, refreshed);
        }
      } catch (e) {
        if (current())
          setError(
            e instanceof Error ? e.message : "状态同步失败，请手动刷新。",
          );
      }
      if (current()) timer = setTimeout(poll, 3000);
    };
    timer = setTimeout(poll, 2500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [order?.id, order?.status, data.mode, busy, arriving]);
  function requestCreate() {
    if (!sessionReady) return;
    if (
      !Number.isSafeInteger(contribution) ||
      contribution < 100 ||
      contribution > 500000
    ) {
      setError("请输入 1–5,000 元的金额，最多两位小数。");
      return;
    }
    currentRequest.current = null;
    setError("");
    showPaymentNotice("create");
  }
  function acknowledgeNotice() {
    if (
      noticeStarted === null ||
      Date.now() - noticeStarted < paymentNoticeDelayMs ||
      busy
    )
      return;
    setNoticeRead(true);
    setNoticeStarted(null);
    if (noticeAction.current === "create") void create();
  }
  async function create() {
    if (!sessionReady) return;
    const request = beginRequest(null);
    const key = requestKey.current;
    const current = () => owns(request, null) && requestKey.current === key;
    function accept(next: Order) {
      if (!orderIdPattern.test(next.id) || next.amount !== contribution) {
        setError("订单信息不匹配，请重试。");
        return;
      }
      request.id = next.id;
      receive(request, next);
      updateReturnOrder(next.id);
      if (next.status !== "pending" && next.status !== "creating") return;
      try {
        localStorage.setItem("purplepay.pending", next.id);
      } catch {
        onNotice("本次订单已创建，刷新页面后可能无法自动恢复。");
      }
    }
    setBusy(true);
    setError("");
    try {
      const next = await api<Order>("/orders", "POST", {
        amount: contribution,
        note,
        requestKey: key,
      });
      if (current()) accept(next);
    } catch (e) {
      if (!current()) return;
      setError(e instanceof Error ? e.message : "暂时无法生成二维码");
      if (e instanceof ApiError && e.data?.order) {
        accept(e.data.order as Order);
      }
    } finally {
      if (currentRequest.current === request && key === requestKey.current)
        setBusy(false);
    }
  }
  async function refresh(demo = false) {
    if (!order || busy || arriving) return;
    const id = order.id;
    const request = beginRequest(id);
    setBusy(true);
    setError("");
    setQrFailed(false);
    try {
      const next = await api<Order>(
        `/orders/${id}/${demo ? "demo-confirm" : "refresh"}`,
        "POST",
        {},
      );
      if (!owns(request, id)) return;
      if (next.id !== id) throw new Error("订单编号不匹配，请重新查单。");
      receive(request, next);
    } catch (e) {
      if (owns(request, id))
        setError(e instanceof Error ? e.message : "暂时无法确认");
    } finally {
      if (owns(request, id)) setBusy(false);
    }
  }
  const provisional = order?.status === "creating";
  const displayAmount = order
    ? provisional
      ? order.amount
      : order.payable
    : contribution;
  const remaining = order
    ? Math.max(0, Math.floor((order.expires - now) / 1000))
    : 0;
  const expired =
    order &&
    (order.status === "expired" ||
      (order.status === "pending" && remaining === 0));
  const reset = () => {
    editSelection();
    clearTimeout(arrivalTimer.current);
    setArriving(false);
    setBusy(false);
    setOrder(null);
    setError("");
    setQrFailed(false);
    setNoticeRead(false);
    setNoticeStarted(null);
    if (order) clearPending(order.id);
    updateReturnOrder();
  };
  return (
    <section
      className={`support-card ${order ? "checkout-card" : ""}`}
      id="support"
      aria-label="支持项目"
    >
      {!order ? (
        <>
          <div className="card-topline">
            <h2>
              <Heart size={20} /> 留一份心意
            </h2>
            <span>自愿支持</span>
          </div>
          <div className="amount-options">
            {([10, 30, 50, 100, 200, 500] as const).map((value) => {
              const isSelected = !custom && selected === value;
              return (
                <button
                  key={value}
                  disabled={busy}
                  className={isSelected ? "selected" : ""}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setError("");
                    setSelected(value);
                    setCustom("");
                    editSelection();
                  }}
                >
                  <span>¥</span> {value}{" "}
                  {isSelected && (
                    <Check
                      className="amount-check"
                      size={13}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
          <label className="custom-amount">
            <span>¥</span>
            <input
              inputMode="decimal"
              aria-label="自定义支持金额"
              placeholder="自定义金额"
              value={custom}
              disabled={busy}
              onChange={(e) => {
                setError("");
                setCustom(e.target.value);
                editSelection();
              }}
            />
            <small>元</small>
          </label>
          <label className="note-input">
            <span>
              留一句话 <small>可选 · {note.length} / 100</small>
            </span>
            <input
              aria-label="祝福留言"
              placeholder="给同行的人捎句话…"
              maxLength={100}
              value={note}
              disabled={busy}
              onChange={(e) => {
                setNote(e.target.value);
                editSelection();
              }}
            />
          </label>
          <div className="donor-identity">
            {data.viewer.avatarUrl ? (
              <Avatar name={data.viewer.name} src={data.viewer.avatarUrl} />
            ) : (
              <UserRound size={16} />
            )}
            <div>
              <span>
                {data.viewer.authenticated ? data.viewer.name : "匿名支持"}
              </span>
              <small>
                {data.viewer.authenticated
                  ? "以当前账号记名"
                  : "每笔独立记名，不累计"}
              </small>
            </div>
            {!data.viewer.authenticated && (
              <button onClick={onLogin} disabled={!sessionReady}>
                登录后累计 <ArrowRight size={13} />
              </button>
            )}
          </div>

          <ErrorMessage message={error} />
          <button
            className="primary contribute-button"
            onClick={requestCreate}
            disabled={busy || !sessionReady || !data.paymentReady}
          >
            {busy ? (
              <LoaderCircle className="spin" size={18} />
            ) : (
              <Droplets size={18} />
            )}
            <span>
              {busy
                ? "正在生成…"
                : data.paymentReady
                  ? `注入 ${Number.isFinite(contribution) ? `¥${money(contribution, contribution % 100 ? 2 : 0)}` : "心意"}`
                  : "收款准备中"}
            </span>
            <ArrowRight size={18} />
          </button>
          <p className="payment-assurance">
            <ShieldCheck size={13} />
            {data.mode === "demo"
              ? "演示流程 · 无需实际付款"
              : "支付宝扫码 · 到账后自动汇入"}
          </p>
        </>
      ) : order.status === "confirmed" ? (
        <div
          role="status"
          className={`payment-success ${arriving ? "is-arriving" : ""}`}
        >
          <div className="success-symbol">
            {arriving ? <Droplets size={32} /> : <Check size={32} />}
          </div>
          <span className="tiny-label">
            {arriving ? "心意正在汇聚" : "已确认到账"}
          </span>
          <h2>{arriving ? "一滴微光，正在入池" : "池子里，有了你的光。"}</h2>
          <strong>¥{money(order.received)}</strong>
          <p>
            {order.name}
            <br />
            谢谢你，与我们一起守护这段旅程。
          </p>
          <div className="success-receipt">
            <CheckCircle2 size={16} />
            <span>你的心意已记入公开账本</span>
          </div>
          {!arriving && data.project.flightEnabled && order.psmInvite && (
            <div className="psm-invitation" role="note">
              <p>尝试做一次PSM（过失速机动）？</p>
              <code>{psmHint}</code>
            </div>
          )}
          <button className="secondary" onClick={reset} disabled={arriving}>
            继续看看 <ArrowRight size={16} />
          </button>
        </div>
      ) : (
        <div ref={checkout} className="checkout-content">
          <button
            className="text-button back-button"
            disabled={busy || arriving}
            onClick={reset}
          >
            <ChevronLeft size={15} />
            修改金额
          </button>
          <h2>
            {arriving
              ? "一滴微光，正在入池"
              : expired
                ? "二维码已过期"
                : order.status === "review"
                  ? "这笔心意正在核查"
                  : "扫码支持"}
          </h2>
          <p className="payable-caption">
            {provisional
              ? provisionalCaption
              : data.mode === "demo"
                ? "本次演示金额"
                : "请使用支付宝，准确支付"}
          </p>
          <strong className="payable-amount">¥{money(displayAmount)}</strong>
          <p className="checkout-donor">本笔记名：{order.name}</p>
          {!provisional && order.payable !== order.amount && (
            <p className="tail-note">
              包含 ¥{money(order.payable - order.amount)} 识别尾差，将全额入池
            </p>
          )}
          <div
            ref={qrRef}
            className={`qr-frame ${arriving ? "qr-melting" : ""}`}
          >
            {order.status === "pending" &&
            order.qrUrl &&
            !expired &&
            !qrFailed &&
            noticeRead ? (
              <img
                src={order.qrUrl}
                alt={
                  staticDemo
                    ? "演示二维码，不会付款"
                    : "本次支持的支付宝收款二维码"
                }
                onError={() => setQrFailed(true)}
              />
            ) : (
              <div className="qr-placeholder">
                {expired ? <Clock3 size={42} /> : <QrCode size={42} />}
                <span>
                  {expired
                    ? "二维码已过期"
                    : !noticeRead
                      ? "阅读付款说明后显示二维码"
                      : qrFailed
                        ? "二维码加载失败"
                        : "等待收款信息"}
                </span>
              </div>
            )}
            {data.mode === "demo" && !expired && (
              <span className="demo-qr-label">演示码 · 无需扫码</span>
            )}
          </div>
          {!expired && !noticeRead && (
            <button
              className="primary full-width"
              onClick={() => showPaymentNotice("resume")}
            >
              阅读付款说明 <ArrowRight size={16} />
            </button>
          )}
          {!expired && order.status === "pending" && (
            <p className="checkout-countdown">
              <span className="status-dot" />
              等待到账 <i />{" "}
              {Math.floor(remaining / 60)
                .toString()
                .padStart(2, "0")}
              :{(remaining % 60).toString().padStart(2, "0")}
            </p>
          )}
          <ErrorMessage message={error} />
          {expired ? (
            <button className="primary" onClick={reset}>
              重新选择金额 <ArrowRight size={16} />
            </button>
          ) : order.status === "review" ? (
            <p className="muted">
              支付记录有变动，项目管理员核查后会更新资金账本。
            </p>
          ) : (
            <>
              {data.mode === "demo" ? (
                <button
                  className="primary"
                  disabled={busy || arriving || (staticDemo && !noticeRead)}
                  onClick={() => refresh(true)}
                >
                  {busy ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <SparkleDrop />
                  )}
                  {arriving
                    ? "心意正在汇聚…"
                    : staticDemo
                      ? "模拟扫码到账"
                      : "体验支付成功"}
                </button>
              ) : (
                <button
                  className="secondary"
                  disabled={busy || arriving}
                  onClick={() => refresh()}
                >
                  <RefreshCw size={15} className={busy ? "spin" : ""} />
                  {arriving ? "心意正在汇聚…" : "我已支付，查询到账"}
                </button>
              )}
              {order.status === "pending" &&
                order.checkoutUrl &&
                noticeRead && (
                  <a
                    className="text-button checkout-link"
                    href={order.checkoutUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    打开支付宝收银台 <ExternalLink size={13} />
                  </a>
                )}
              {(qrFailed || order.status === "creating") && (
                <button
                  className="text-button"
                  onClick={() => refresh()}
                  disabled={busy || arriving}
                >
                  重试原订单
                </button>
              )}
            </>
          )}
          <p className="payment-assurance">
            <ShieldCheck size={13} />
            {data.mode === "demo"
              ? "点击按钮，观看你的心意化作液滴"
              : "到账确认后，心意会自动化作液滴"}
          </p>
        </div>
      )}
      {noticeStarted !== null && (
        <Modal
          title={
            data.project.paymentNoticeTitle ||
            paymentNoticeDefaults.paymentNoticeTitle
          }
          onClose={() => setNoticeStarted(null)}
        >
          <div className="payment-reading">
            <div className="payment-reading-summary">
              <div className="payment-reading-symbol">
                <ShieldCheck size={23} />
              </div>
              <span>
                {provisional
                  ? provisionalCaption
                  : order
                    ? "本单应付"
                    : "所选金额"}
              </span>
              <strong>¥{money(displayAmount)}</strong>
            </div>
            <p className="payment-reading-body">
              {data.project.paymentNoticeBody ||
                paymentNoticeDefaults.paymentNoticeBody}
            </p>
            <button
              className="primary full-width notice-confirm"
              disabled={noticeRemaining > 0 || busy}
              onClick={acknowledgeNotice}
            >
              {noticeRemaining > 0 ? (
                <Clock3 size={17} />
              ) : (
                <QrCode size={17} />
              )}
              {noticeRemaining > 0
                ? `请阅读说明 · ${noticeRemaining} 秒`
                : "我已了解，显示付款码"}
            </button>
            <button
              className="text-button payment-reading-cancel"
              onClick={() => setNoticeStarted(null)}
            >
              暂不付款
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
const SparkleDrop = () => <Droplets size={18} />;
