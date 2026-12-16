import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  EyeOff,
  Link2,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ListChecks,
  UserCheck,
  UserRound,
} from "lucide-react";
import { ago, api, date, invalidateQueries, money } from "./api";
import type {
  ForumUserOption,
  SelectableUnpaidOrder,
  SuspectedCredit,
  SuspectedCreditsResponse,
} from "./types";
import { Avatar, ErrorMessage } from "./ui";

type AttributionMode = "order" | "forum" | "anonymous";

type CardDraft = {
  mode: AttributionMode;
  orderId: string;
  donorId: string;
  forumQuery: string;
  note: string;
  noteEdited: boolean;
  confirmRisky: boolean;
};

function buildInitialDraft(
  item: SuspectedCredit,
  selectableOrders: SelectableUnpaidOrder[],
  forumUsers: ForumUserOption[],
): CardDraft {
  const defaultOrderId =
    item.recommendedOrderId ||
    item.candidates[0]?.orderId ||
    selectableOrders[0]?.orderId ||
    "";
  const matchedOrder =
    item.candidates.find((c) => c.orderId === defaultOrderId) ||
    selectableOrders.find((o) => o.orderId === defaultOrderId);
  const mode: AttributionMode =
    item.recommendedMode === "order" && defaultOrderId
      ? "order"
      : item.recommendedMode === "forum" && forumUsers.length > 0
        ? "forum"
        : "anonymous";
  return {
    mode,
    orderId: defaultOrderId,
    donorId: mode === "forum" ? forumUsers[0]?.id || "" : "",
    forumQuery: "",
    note: mode === "order" ? matchedOrder?.note || "" : "",
    noteEdited: false,
    confirmRisky: false,
  };
}

export function SuspectedCreditsPanel({
  onChanged,
  onPendingCountChange,
}: {
  onChanged: () => Promise<void>;
  onPendingCountChange?: (count: number) => void;
}) {
  const [payload, setPayload] = useState<SuspectedCreditsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<"pending" | "ignored">("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [drafts, setDrafts] = useState<Record<string, CardDraft>>({});

  const syncDrafts = useCallback((next: SuspectedCreditsResponse) => {
    const validOrderIds = new Set<string>([
      ...next.selectableOrders.map((o) => o.orderId),
      ...next.rows.flatMap((r) => r.candidates.map((c) => c.orderId)),
    ]);
    setDrafts((prev) => {
      const updated: Record<string, CardDraft> = {};
      for (const row of next.rows) {
        const old = prev[row.ledgerEntryId];
        if (!old) {
          updated[row.ledgerEntryId] = buildInitialDraft(
            row,
            next.selectableOrders,
            next.forumUsers,
          );
          continue;
        }
        const orderStillValid = old.orderId && validOrderIds.has(old.orderId);
        if (old.mode === "order" && !orderStillValid) {
          updated[row.ledgerEntryId] = buildInitialDraft(
            row,
            next.selectableOrders,
            next.forumUsers,
          );
        } else {
          updated[row.ledgerEntryId] = old;
        }
      }
      return updated;
    });
  }, []);

  const load = useCallback(
    async (manual = false) => {
      setLoading(true);
      if (manual) {
        setError("");
        setSuccess("");
      }
      try {
        const res = await api<SuspectedCreditsResponse>(
          "/admin/unmatched-credits",
        );
        setPayload(res);
        syncDrafts(res);
        onPendingCountChange?.(res.summary.pendingCount);
      } catch (e) {
        setError(e instanceof Error ? e.message : "读取疑似款项失败");
      } finally {
        setLoading(false);
      }
    },
    [onPendingCountChange, syncDrafts],
  );

  useEffect(() => {
    void load();
  }, [load]);

  function updateDraft(id: string, patch: Partial<CardDraft>) {
    setDrafts((prev) => {
      const current = prev[id];
      if (!current) return prev;
      return { ...prev, [id]: { ...current, ...patch } };
    });
  }

  async function handleIgnore(item: SuspectedCredit) {
    setBusyId(item.ledgerEntryId);
    setError("");
    setSuccess("");
    try {
      const res = await api<SuspectedCreditsResponse>(
        `/admin/unmatched-credits/${item.ledgerEntryId}/ignore`,
        "POST",
        { note: item.nonQrHint.reason || "" },
      );
      setPayload(res);
      syncDrafts(res);
      onPendingCountChange?.(res.summary.pendingCount);
      setSuccess(
        `已忽略流水 ¥${money(item.amountCents)}（可在「已忽略」中恢复）`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "忽略失败，请重试。");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestore(item: SuspectedCredit) {
    setBusyId(item.ledgerEntryId);
    setError("");
    setSuccess("");
    try {
      const res = await api<SuspectedCreditsResponse>(
        `/admin/unmatched-credits/${item.ledgerEntryId}/restore`,
        "POST",
        {},
      );
      setPayload(res);
      syncDrafts(res);
      onPendingCountChange?.(res.summary.pendingCount);
      setSuccess(`已将 ¥${money(item.amountCents)} 恢复至待处理列表`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "恢复失败，请重试。");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSettle(item: SuspectedCredit) {
    if (!payload) return;
    const draft =
      drafts[item.ledgerEntryId] ||
      buildInitialDraft(item, payload.selectableOrders, payload.forumUsers);

    if (item.nonQrHint.flagged && !draft.confirmRisky) {
      updateDraft(item.ledgerEntryId, { confirmRisky: true });
      return;
    }

    if (draft.mode === "order" && !draft.orderId) {
      setError("请选择要关联的待付订单，或切换为其他归属方式。");
      return;
    }
    if (draft.mode === "forum" && !draft.donorId) {
      setError("请选择一位已登录过本站的站点用户。");
      return;
    }

    setBusyId(item.ledgerEntryId);
    setError("");
    setSuccess("");
    try {
      const res = await api<
        SuspectedCreditsResponse & {
          settledAmount: number;
          donorName: string;
        }
      >(`/admin/unmatched-credits/${item.ledgerEntryId}/settle`, "POST", {
        mode: draft.mode,
        ...(draft.mode === "order"
          ? {
              orderId: draft.orderId,
              ...(draft.donorId ? { donorId: draft.donorId } : {}),
            }
          : {}),
        ...(draft.mode === "forum" ? { donorId: draft.donorId } : {}),
        note: draft.note,
      });
      setPayload(res);
      syncDrafts(res);
      onPendingCountChange?.(res.summary.pendingCount);
      invalidateQueries();
      await onChanged();
      setSuccess(
        `已成功将 ¥${money(res.settledAmount)} 归属至「${res.donorName}」并汇入资金池`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "手动归属入池失败，请重试。");
    } finally {
      setBusyId(null);
    }
  }

  const rows =
    payload?.rows.filter((row) =>
      view === "ignored" ? row.ignored : !row.ignored,
    ) || [];

  return (
    <div className="admin-form admin-reconcile">
      <div className="reconcile-toolbar">
        <div
          className="reconcile-tabs"
          role="tablist"
          aria-label="疑似款项状态筛选"
        >
          <button
            type="button"
            role="tab"
            aria-selected={view === "pending"}
            className={view === "pending" ? "active" : ""}
            onClick={() => setView("pending")}
          >
            待处理
            <span className="reconcile-count">
              {payload?.summary.pendingCount ?? 0}
            </span>
            {(payload?.summary.autoMatchedCount ?? 0) > 0 && (
              <small className="reconcile-auto-pill">
                自动匹配 {payload?.summary.autoMatchedCount}
              </small>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "ignored"}
            className={view === "ignored" ? "active" : ""}
            onClick={() => setView("ignored")}
          >
            已忽略
            <span className="reconcile-count">
              {payload?.summary.ignoredCount ?? 0}
            </span>
          </button>
        </div>
        <button
          type="button"
          className="secondary reconcile-refresh-btn"
          disabled={loading || busyId !== null}
          onClick={() => void load(true)}
        >
          <RefreshCw size={14} className={loading ? "spin" : ""} />
          同步流水
        </button>
      </div>

      <details className="reconcile-intro">
        <summary>哪些流水需要人工核对？</summary>
        <p className="field-hint">
          付款漏带分位尾数、二维码超时后付款或直接转账的款项会暂存于此。系统根据下单时间、金额和站点登录身份推荐匹配。确认后，收款服务按实际到账金额结算入池。理财赎回等非众筹入账可直接忽略。
        </p>
      </details>

      <ErrorMessage message={error} />
      {success && (
        <p className="success-message" role="status">
          <Check size={16} />
          {success}
        </p>
      )}

      {loading && !payload ? (
        <div className="empty-state">
          <LoaderCircle className="spin" size={20} />
        </div>
      ) : rows.length === 0 ? (
        <div className="reconcile-empty">
          <ListChecks size={20} />
          <strong>
            {view === "pending"
              ? "当前没有待处理的疑似款项"
              : "暂无已忽略的流水记录"}
          </strong>
          <p>
            {view === "pending"
              ? "所有已确认的众筹款项均已自动对账汇入资金池。"
              : "被标记为非众筹收款的流水会收纳在此处，随时可恢复。"}
          </p>
        </div>
      ) : (
        <div className="reconcile-list">
          {rows.map((item) => {
            const draft =
              drafts[item.ledgerEntryId] ||
              buildInitialDraft(
                item,
                payload?.selectableOrders || [],
                payload?.forumUsers || [],
              );
            const isBusy = busyId === item.ledgerEntryId;
            const recommendedCand =
              item.candidates.find(
                (c) => c.orderId === item.recommendedOrderId,
              ) || item.candidates[0];

            // Build merged order options: item.candidates first, then remaining selectableOrders
            const candidateIds = new Set(item.candidates.map((c) => c.orderId));
            const extraOrders = (payload?.selectableOrders || []).filter(
              (o) => !candidateIds.has(o.orderId),
            );
            const hasAnyOrder =
              item.candidates.length > 0 || extraOrders.length > 0;

            const activeOrderCand = item.candidates.find(
              (c) => c.orderId === draft.orderId,
            );
            const activeExtraOrder = extraOrders.find(
              (o) => o.orderId === draft.orderId,
            );
            const selectedOrderInfo =
              activeOrderCand || activeExtraOrder || null;

            const forumQuery = draft.forumQuery.trim().toLowerCase();
            const filteredForumUsers = (payload?.forumUsers || []).filter(
              (u) =>
                !forumQuery ||
                u.name.toLowerCase().includes(forumQuery) ||
                u.uid.includes(forumQuery) ||
                `#${u.uid}` === forumQuery,
            );

            return (
              <article
                className={`reconcile-card ${item.recommendedOrderId ? "is-matched" : ""} ${item.nonQrHint.flagged ? "is-nonqr" : ""}`}
                key={item.ledgerEntryId}
              >
                <div className="reconcile-card-head">
                  <div className="reconcile-amount-group">
                    <strong className="reconcile-amount">
                      + ¥{money(item.amountCents)}
                    </strong>
                    {recommendedCand && !item.ignored && (
                      <span
                        className={`reconcile-badge ${recommendedCand.confidence === "high" ? "high" : "medium"}`}
                      >
                        <ListChecks size={12} />
                        {recommendedCand.isForumUser
                          ? `自动匹配站点用户：${recommendedCand.donorName} (#${recommendedCand.uid})`
                          : "自动匹配待付匿名单"}{" "}
                        · {recommendedCand.reason}
                      </span>
                    )}
                    {item.nonQrHint.flagged && (
                      <span className="reconcile-badge warning">
                        <AlertTriangle size={12} />
                        {item.nonQrHint.reason}
                      </span>
                    )}
                  </div>
                  <div className="reconcile-time">
                    <span>{date(item.occurredAt)}</span>
                    <small>{ago(item.occurredAt)}</small>
                  </div>
                </div>

                <div className="reconcile-meta-grid">
                  <div>
                    <small>付款方脱敏账号</small>
                    <span>{item.otherAccount || "未知账号"}</span>
                  </div>
                  <div>
                    <small>账单摘要</small>
                    <span>{item.memo || "—"}</span>
                  </div>
                  <div>
                    <small>支付宝流水号</small>
                    <span className="mono">
                      {item.providerOrderNo || item.ledgerEntryId}
                    </span>
                  </div>
                  {item.merchantOrderNo && (
                    <div>
                      <small>关联单号</small>
                      <span className="mono">{item.merchantOrderNo}</span>
                    </div>
                  )}
                </div>

                {item.ignored ? (
                  <div className="reconcile-ignored-bar">
                    <span>
                      已忽略
                      {item.ignoredActor
                        ? ` · 操作人：${item.ignoredActor}`
                        : ""}
                      {item.ignoredAt ? ` · ${ago(item.ignoredAt)}` : ""}
                    </span>
                    <button
                      type="button"
                      className="secondary member-action-btn"
                      disabled={isBusy}
                      onClick={() => void handleRestore(item)}
                    >
                      {isBusy ? (
                        <LoaderCircle size={14} className="spin" />
                      ) : (
                        <RotateCcw size={14} />
                      )}
                      恢复至待处理
                    </button>
                  </div>
                ) : (
                  <>
                    <h2 className="reconcile-heading">款项归属</h2>
                    <div
                      className="reconcile-mode-switch"
                      role="radiogroup"
                      aria-label="选择款项归属方式"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={draft.mode === "order"}
                        className={draft.mode === "order" ? "active" : ""}
                        disabled={!hasAnyOrder}
                        onClick={() => {
                          const targetId =
                            draft.orderId ||
                            item.recommendedOrderId ||
                            item.candidates[0]?.orderId ||
                            extraOrders[0]?.orderId ||
                            "";
                          const found =
                            item.candidates.find(
                              (c) => c.orderId === targetId,
                            ) ||
                            extraOrders.find((o) => o.orderId === targetId);
                          updateDraft(item.ledgerEntryId, {
                            mode: "order",
                            orderId: targetId,
                            donorId: "",
                            note: draft.noteEdited
                              ? draft.note
                              : found?.note || "",
                            confirmRisky: false,
                          });
                        }}
                      >
                        <Link2 size={14} />
                        关联待付订单
                        {item.candidates.length > 0 && (
                          <b>{item.candidates.length}</b>
                        )}
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={draft.mode === "forum"}
                        className={draft.mode === "forum" ? "active" : ""}
                        onClick={() =>
                          updateDraft(item.ledgerEntryId, {
                            mode: "forum",
                            donorId:
                              draft.donorId || payload?.forumUsers[0]?.id || "",
                            note: draft.noteEdited ? draft.note : "",
                            confirmRisky: false,
                          })
                        }
                      >
                        <UserCheck size={14} />
                        手动绑定站点用户
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={draft.mode === "anonymous"}
                        className={draft.mode === "anonymous" ? "active" : ""}
                        onClick={() =>
                          updateDraft(item.ledgerEntryId, {
                            mode: "anonymous",
                            donorId: "",
                            note: draft.noteEdited ? draft.note : "",
                            confirmRisky: false,
                          })
                        }
                      >
                        <UserRound size={14} />
                        转为独立匿名捐赠
                      </button>
                    </div>

                    <div className="reconcile-body">
                      {draft.mode === "order" && (
                        <div className="reconcile-order-panel">
                          <label className="reconcile-field-label">
                            选择要转化的待付订单
                            <select
                              value={draft.orderId}
                              onChange={(e) => {
                                const nextOrderId = e.target.value;
                                const nextOrder =
                                  item.candidates.find(
                                    (c) => c.orderId === nextOrderId,
                                  ) ||
                                  extraOrders.find(
                                    (o) => o.orderId === nextOrderId,
                                  );
                                updateDraft(item.ledgerEntryId, {
                                  orderId: nextOrderId,
                                  donorId: "",
                                  note: nextOrder?.note || "",
                                  noteEdited: false,
                                  confirmRisky: false,
                                });
                              }}
                            >
                              {item.candidates.length > 0 && (
                                <optgroup label="智能匹配推荐">
                                  {item.candidates.map((cand) => (
                                    <option
                                      key={cand.orderId}
                                      value={cand.orderId}
                                    >
                                      [推荐 · {cand.deltaLabel}]{" "}
                                      {cand.donorName}
                                      {cand.uid ? ` (UID #${cand.uid})` : ""} ·
                                      应付 ¥{money(cand.payableAmountCents)}
                                      {cand.note ? ` · 「${cand.note}」` : ""}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              {extraOrders.length > 0 && (
                                <optgroup label="其他近期未付订单">
                                  {extraOrders.map((ord) => (
                                    <option
                                      key={ord.orderId}
                                      value={ord.orderId}
                                    >
                                      {ord.donorName}
                                      {ord.uid ? ` (UID #${ord.uid})` : ""} ·
                                      应付 ¥{money(ord.payableAmountCents)} ·{" "}
                                      {date(ord.createdAt)}
                                      {ord.note ? ` · 「${ord.note}」` : ""}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                          </label>

                          {selectedOrderInfo && (
                            <div className="reconcile-order-preview">
                              <div className="reconcile-donor-row">
                                <Avatar
                                  name={selectedOrderInfo.donorName}
                                  src={selectedOrderInfo.avatarUrl}
                                  index={0}
                                />
                                <div>
                                  <strong>
                                    {selectedOrderInfo.donorName}
                                    {selectedOrderInfo.uid ? (
                                      <small className="entry-tag">
                                        站点 UID #{selectedOrderInfo.uid}
                                      </small>
                                    ) : (
                                      <small className="entry-tag">
                                        未登录匿名订单
                                      </small>
                                    )}
                                  </strong>
                                  <p>
                                    下单本金 ¥
                                    {money(
                                      selectedOrderInfo.requestedAmountCents,
                                    )}{" "}
                                    · 应付 ¥
                                    {money(
                                      selectedOrderInfo.payableAmountCents,
                                    )}{" "}
                                    · 实际到账 <b>¥{money(item.amountCents)}</b>
                                    {"deltaLabel" in selectedOrderInfo
                                      ? ` · ${selectedOrderInfo.deltaLabel}`
                                      : ""}
                                  </p>
                                </div>
                              </div>

                              {!selectedOrderInfo.isForumUser &&
                                (payload?.forumUsers.length ?? 0) > 0 && (
                                  <label className="reconcile-sub-field">
                                    可选：将该笔匿名待付订单补充归属给已登录站点用户
                                    <select
                                      value={draft.donorId}
                                      onChange={(e) =>
                                        updateDraft(item.ledgerEntryId, {
                                          donorId: e.target.value,
                                        })
                                      }
                                    >
                                      <option value="">
                                        保持原单匿名身份（
                                        {selectedOrderInfo.donorName}）
                                      </option>
                                      {payload?.forumUsers.map((u) => (
                                        <option key={u.id} value={u.id}>
                                          绑定给站点用户：{u.name} (UID #{u.uid}
                                          )
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                )}

                              <label className="reconcile-sub-field">
                                公示留言（默认保留下单留言，可微调）
                                <input
                                  value={draft.note}
                                  maxLength={100}
                                  placeholder="选填，100 字以内"
                                  onChange={(e) =>
                                    updateDraft(item.ledgerEntryId, {
                                      note: e.target.value,
                                      noteEdited: true,
                                    })
                                  }
                                />
                              </label>
                            </div>
                          )}
                        </div>
                      )}

                      {draft.mode === "forum" && (
                        <div className="reconcile-forum-panel">
                          <label className="reconcile-field-label">
                            搜索并选择已登录过本站的站点用户
                            <div className="reconcile-search-box">
                              <Search size={14} />
                              <input
                                value={draft.forumQuery}
                                onChange={(e) =>
                                  updateDraft(item.ledgerEntryId, {
                                    forumQuery: e.target.value,
                                  })
                                }
                                placeholder="按站点昵称或 UID 筛选…"
                              />
                            </div>
                          </label>
                          {filteredForumUsers.length === 0 ? (
                            <p className="field-hint">
                              未找到匹配的站点成员，请确认对方已登录过本站。
                            </p>
                          ) : (
                            <div
                              className="reconcile-user-grid"
                              role="listbox"
                              aria-label="已登录站点用户列表"
                            >
                              {filteredForumUsers.slice(0, 12).map((u, idx) => {
                                const selected = draft.donorId === u.id;
                                return (
                                  <button
                                    type="button"
                                    role="option"
                                    aria-selected={selected}
                                    key={u.id}
                                    className={`reconcile-user-option ${selected ? "selected" : ""}`}
                                    onClick={() =>
                                      updateDraft(item.ledgerEntryId, {
                                        donorId: u.id,
                                      })
                                    }
                                  >
                                    <Avatar
                                      name={u.name}
                                      src={u.avatarUrl}
                                      index={idx}
                                    />
                                    <div>
                                      <strong>{u.name}</strong>
                                      <small>UID #{u.uid}</small>
                                    </div>
                                    {selected && <Check size={14} />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          <label className="reconcile-sub-field">
                            备注留言（选填，将随该笔捐赠在透明账本展示）
                            <input
                              value={draft.note}
                              maxLength={100}
                              placeholder="选填，100 字以内"
                              onChange={(e) =>
                                updateDraft(item.ledgerEntryId, {
                                  note: e.target.value,
                                  noteEdited: true,
                                })
                              }
                            />
                          </label>
                        </div>
                      )}

                      {draft.mode === "anonymous" && (
                        <div className="reconcile-anon-panel">
                          <p className="reconcile-anon-desc">
                            无法确认具体归属时，将为这笔流水生成一条
                            <strong>匿名支持记录</strong>
                            ，并按实际到账{" "}
                            <strong>¥{money(item.amountCents)}</strong>{" "}
                            汇入资金池（累计榜中每份匿名捐赠彼此独立，不会混同合并）。
                          </p>
                          <label className="reconcile-sub-field">
                            备注留言（选填）
                            <input
                              value={draft.note}
                              maxLength={100}
                              placeholder="选填，例如：手动归集未备注赞助"
                              onChange={(e) =>
                                updateDraft(item.ledgerEntryId, {
                                  note: e.target.value,
                                  noteEdited: true,
                                })
                              }
                            />
                          </label>
                        </div>
                      )}
                    </div>

                    <div className="reconcile-actions">
                      <button
                        type="button"
                        className="secondary reconcile-ignore-btn"
                        disabled={isBusy}
                        onClick={() => void handleIgnore(item)}
                      >
                        <EyeOff size={14} />
                        忽略此笔
                      </button>

                      <div className="reconcile-confirm-group">
                        {draft.confirmRisky && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={isBusy}
                            onClick={() =>
                              updateDraft(item.ledgerEntryId, {
                                confirmRisky: false,
                              })
                            }
                          >
                            取消
                          </button>
                        )}
                        <button
                          type="button"
                          className={`primary reconcile-submit-btn ${draft.confirmRisky ? "risky-confirm" : ""}`}
                          disabled={
                            isBusy ||
                            (draft.mode === "order" && !draft.orderId) ||
                            (draft.mode === "forum" && !draft.donorId)
                          }
                          onClick={() => void handleSettle(item)}
                        >
                          {isBusy ? (
                            <LoaderCircle size={15} className="spin" />
                          ) : (
                            <Check size={15} />
                          )}
                          {draft.confirmRisky
                            ? `确认无误，仍汇入 ¥${money(item.amountCents)}`
                            : `确认绑定并汇入 ¥${money(item.amountCents)}`}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
