const DAY = 86400000;
const OFFSET = 8 * 3600000;
export const chinaDay = (time) =>
  new Date(time + OFFSET).toISOString().slice(0, 10);

/** Cash movement by posting date. Adjustments remain separate from donations. */
export function dashboard(store, days = 7, now = Date.now()) {
  const today = Math.floor((now + OFFSET) / DAY) * DAY - OFFSET;
  const start = today - 90 * DAY;
  const buckets = store.db
    .prepare(
      `SELECT
    date(created / 1000, 'unixepoch', '+8 hours') date,
    SUM(CASE WHEN kind='donation' THEN amount ELSE 0 END) income,
    -SUM(CASE WHEN kind='withdrawal' THEN amount ELSE 0 END) expense,
    SUM(CASE WHEN kind='adjustment' THEN amount ELSE 0 END) adjustment,
    COUNT(CASE WHEN kind='donation' THEN 1 END) count
    FROM ledger WHERE created>=? AND created<=? GROUP BY date`,
    )
    .all(start, now);
  const byDay = new Map(buckets.map((row) => [row.date, row]));
  const calendar = Array.from({ length: 91 }, (_, i) => {
    const date = chinaDay(start + i * DAY);
    const row = byDay.get(date) || {
      date,
      income: 0,
      expense: 0,
      adjustment: 0,
      count: 0,
    };
    return { ...row, net: row.income - row.expense + row.adjustment };
  });
  const sum = (rows) =>
    rows.reduce(
      (total, row) => ({
        income: total.income + row.income,
        expense: total.expense + row.expense,
        adjustment: total.adjustment + row.adjustment,
        count: total.count + row.count,
        net: total.net + row.net,
      }),
      { income: 0, expense: 0, adjustment: 0, count: 0, net: 0 },
    );
  return {
    generatedAt: now,
    timezone: "Asia/Shanghai",
    days,
    totals: store.summary(),
    today: sum(calendar.slice(-1)),
    sevenDays: sum(calendar.slice(-7)),
    period: sum(calendar.slice(-days)),
    series: calendar.slice(-days),
    calendar,
    categories: store.db
      .prepare(
        `SELECT category, SUM(amount) amount, COUNT(*) count
      FROM withdrawals GROUP BY category ORDER BY amount DESC,category`,
      )
      .all(),
    recent: store.db
      .prepare(
        "SELECT id,kind,amount,name,note,reference,created FROM ledger ORDER BY created DESC,id LIMIT 8",
      )
      .all(),
  };
}
