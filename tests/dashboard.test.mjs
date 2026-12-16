import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../server/store.mjs";
import { dashboard } from "../server/dashboard.mjs";

test("dashboard uses Shanghai posting dates, fills empty days and separates reversals", () => {
  const store = new Store(":memory:", "live");
  try {
    const now = Date.parse("2026-11-08T03:00:00Z");
    const insert = store.db.prepare(
      "INSERT INTO ledger VALUES (?,?,?,?,?,?,?)",
    );
    const add = (id, kind, amount, time) =>
      insert.run(id, kind, amount, "测试", "", id, Date.parse(time));
    add("yesterday", "donation", 10000, "2026-11-07T15:59:59Z");
    add("midnight", "donation", 20000, "2026-11-07T16:00:00Z");
    add("reversal", "adjustment", -5000, "2026-11-08T01:00:00Z");
    add("expense", "withdrawal", -3000, "2026-11-08T02:00:00Z");
    add("seven-day-start", "donation", 700, "2026-11-01T16:00:00Z");
    add("outside-seven", "donation", 900, "2026-11-01T15:59:59Z");
    const result = dashboard(store, 7, now);
    assert.deepEqual(result.today, {
      income: 20000,
      expense: 3000,
      adjustment: -5000,
      count: 1,
      net: 12000,
    });
    assert.equal(result.sevenDays.income, 30700);
    assert.equal(result.series[0].date, "2026-11-02");
    assert.equal(result.series[6].date, "2026-11-08");
    assert.equal(result.calendar.length, 91);
    assert.equal(result.series[2].income, 0);
    assert.equal(
      result.totals.balance,
      result.totals.raised - result.totals.withdrawn,
    );
    const empty = new Store(":memory:", "live");
    try {
      assert.equal(dashboard(empty, 90, now).period.net, 0);
    } finally {
      empty.close();
    }
  } finally {
    store.close();
  }
});
