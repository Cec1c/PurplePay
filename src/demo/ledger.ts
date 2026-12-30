import { normalizeFluidSettings } from "../../shared/fluidSettings.ts";
import type {
  DashboardData,
  DayStats,
  Entry,
  Pool,
  SuspectedCreditsResponse,
} from "../types.ts";
import type { DemoState, DemoOrder, Donation } from "./seedData.ts";

export function summary(s: DemoState): Pool {
  const raised = s.donations.reduce((n, g) => n + g.amount, 0);
  const withdrawn = s.receipts.reduce((n, r) => n + r.amount, 0);
  return {
    project: { ...s.project, ...normalizeFluidSettings(s.project) },
    balance: raised - withdrawn,
    raised,
    withdrawn,
    contributions: s.donations.length,
    updatedAt: s.updatedAt,
  };
}
export function ledger(s: DemoState, query: URLSearchParams) {
  const byId = new Map(s.users.map((u) => [u.id, u]));
  const gifts = s.donations.map((g) => {
    const user = g.donorId ? byId.get(g.donorId) : null;
    return {
      ...g,
      name: user?.name ?? g.name,
      avatarUrl: user?.avatarUrl ?? null,
    };
  });
  let rows: Entry[] = gifts;
  if (query.get("sort") === "cumulative") {
    const totals = new Map<string, Entry>();
    for (const g of gifts) {
      const key = g.donorId ?? g.id;
      const row = totals.get(key);
      if (row) {
        row.amount += g.amount;
        row.count = (row.count ?? 1) + 1;
      } else totals.set(key, { ...g, count: 1 });
    }
    rows = [...totals.values()].sort(
      (a, b) => b.amount - a.amount || b.created - a.created,
    );
  }
  const start = Math.max(0, (Number(query.get("page") || 1) - 1) * 10);
  return { rows: rows.slice(start, start + 10), total: rows.length };
}
export function dashboard(
  s: DemoState,
  days: number,
  now: number,
): DashboardData {
  const day = 86400000;
  const date = (time: number) =>
    new Date(time + 8 * 3600000).toISOString().slice(0, 10);
  const zero = { income: 0, expense: 0, adjustment: 0, net: 0, count: 0 };
  const calendar = Array.from({ length: 91 }, (_, i) => ({
    ...zero,
    date: date(now - (90 - i) * day),
  }));
  const map = new Map(calendar.map((d) => [d.date, d]));
  const categories = new Map<
    string,
    { amount: number; count: number; category: string }
  >();
  const activity: Entry[] = [...s.donations];
  for (const r of s.receipts) {
    const category = categories.get(r.category) ?? {
      amount: 0,
      count: 0,
      category: r.category,
    };
    category.amount += r.amount;
    category.count++;
    categories.set(r.category, category);
    activity.push({
      id: r.id,
      kind: "withdrawal",
      name: r.actor,
      note: r.title,
      reference: r.id,
      amount: -r.amount,
      created: r.created,
    });
  }
  for (const item of activity) {
    const d = map.get(date(item.created));
    if (!d) continue;
    if (item.kind === "donation") {
      d.income += item.amount;
      d.count++;
    } else d.expense -= item.amount;
    d.net += item.amount;
  }
  const sum = (rows: DayStats[]) =>
    rows.reduce(
      (t, d) => ({
        income: t.income + d.income,
        expense: t.expense + d.expense,
        net: t.net + d.net,
        count: t.count + d.count,
        adjustment: 0,
      }),
      zero,
    );
  return {
    generatedAt: now,
    timezone: "Asia/Shanghai",
    days,
    totals: summary(s),
    today: sum(calendar.slice(-1)),
    sevenDays: sum(calendar.slice(-7)),
    period: sum(calendar.slice(-days)),
    series: calendar.slice(-days),
    calendar,
    categories: [...categories.values()].sort((a, b) => b.amount - a.amount),
    recent: activity.sort((a, b) => b.created - a.created).slice(0, 8),
  };
}
export function unmatched(s: DemoState): SuspectedCreditsResponse {
  const forumUsers = s.users.map((u) => ({
    id: u.id,
    uid: u.id.slice(6),
    name: u.name,
    avatarUrl: u.avatarUrl,
    updated: u.updated,
  }));
  const selectableOrders = s.orders
    .filter((o) => !o.received)
    .map((o) => ({
      orderId: o.id,
      donorId: o.donorId,
      uid: o.donorId?.slice(6) ?? null,
      donorName: o.name,
      avatarUrl: s.users.find((u) => u.id === o.donorId)?.avatarUrl,
      isForumUser: !!o.donorId,
      requestedAmountCents: o.amount,
      payableAmountCents: o.payable,
      note: o.note,
      createdAt: o.created,
    }));
  const rows = s.credits.map((item) => {
    const candidates = selectableOrders
      .filter(
        (o) =>
          o.requestedAmountCents === item.amountCents &&
          o.createdAt <= item.occurredAt,
      )
      .map((o) => ({
        ...o,
        providerOrderId: null,
        deltaSeconds: Math.round((item.occurredAt - o.createdAt) / 1000),
        deltaLabel: "下单后到账",
        confidence: "high" as const,
        matchType: "amount_window" as const,
        reason: "下单金额一致，付款时未含尾差",
        score: 90,
      }));
    return {
      ...item,
      candidates,
      recommendedOrderId: candidates[0]?.orderId ?? null,
      recommendedMode: candidates.length
        ? ("order" as const)
        : ("anonymous" as const),
    };
  });
  const pending = rows.filter((r) => !r.ignored);
  return {
    rows,
    selectableOrders,
    forumUsers,
    summary: {
      pendingCount: pending.length,
      ignoredCount: rows.length - pending.length,
      autoMatchedCount: pending.filter((r) => r.recommendedOrderId).length,
    },
  };
}
export function postDonation(
  s: DemoState,
  amount: number,
  now: number,
  donorId: string | null,
  note: string,
  order?: DemoOrder,
) {
  const name =
    s.users.find((u) => u.id === donorId)?.name ??
    order?.name ??
    "热心支持者——" + crypto.randomUUID().slice(0, 8);
  const gift: Donation = {
    id: crypto.randomUUID(),
    kind: "donation",
    amount,
    donorId,
    name,
    anonymous: +!donorId,
    note,
    reference: order?.id ?? "manual",
    created: now,
  };
  s.donations.unshift(gift);
  if (order)
    Object.assign(order, {
      status: "confirmed",
      received: amount,
      qrUrl: null,
      name,
      donorId,
      owner: donorId ?? order.owner,
    });
  return name;
}
