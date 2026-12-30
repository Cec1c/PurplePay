import { test } from "node:test";
import assert from "node:assert/strict";
import { createMockServer } from "../src/demo/mockServer.ts";
import { storageKey, paymentTarget } from "../src/demo/seedData.ts";

function demo() {
  const records = new Map(),
    events = [];
  const storage = {
    getItem: (key) => records.get(key),
    setItem: (key, value) => records.set(key, value),
  };
  const tab = (id) => createMockServer(storage, id, (p) => events.push(p));
  const call = tab("visitor");
  return { call, tab, events, records };
}
const account = {
  email: "guest@example.org",
  password: "test only 2026",
  name: "小月",
};
async function register(call) {
  const c = await call("/auth/register/code", "POST", account);
  assert.match(c.demoCode, /^\d{6}$/);
  await call("/auth/register", "POST", {
    ...account,
    challengeId: c.challengeId,
    code: c.demoCode,
  });
  return call("/me/profile");
}
test("static seed conserves cents, public synthetic receipts, admin and dashboard gates", async () => {
  const { call, records } = demo();
  const boot = await call("/bootstrap");
  assert.equal(boot.balance, 268050);
  assert.equal(boot.raised, 307550);
  assert.equal(boot.withdrawn, 39500);
  assert.equal(boot.project.goal, 500000);
  assert.equal(boot.contributions, 8);
  assert.equal((await call("/ledger")).total, 8);
  const docs = await call("/receipts");
  assert.equal(docs.rows.length, 3);
  assert.ok(docs.rows.every((r) => r.fileUrl.startsWith("data:image/svg+xml")));
  assert.deepEqual([...records.keys()], [storageKey]);
  await assert.rejects(call("/admin/dashboard"), /管理员/);
  await call("/auth/demo", "POST", { role: "admin" });
  const stats = await call("/admin/dashboard?days=30");
  assert.equal(stats.series.length, 30);
  assert.equal(stats.calendar.length, 91);
  assert.equal(stats.period.net, boot.balance);
  assert.equal(stats.categories.length, 3);
  const saved = await call("/admin/project", "PATCH", {
    ...boot.project,
    title: "新标题",
    flightEnabled: false,
    paymentNoticeTitle: "阅读后模拟付款",
  });
  assert.equal(saved.project.revision, 2);
  assert.equal((await call("/bootstrap")).project.flightEnabled, false);
  await assert.rejects(call("/admin/project", "PATCH", boot.project), /刷新/);
});
test("static password reset consumes the challenge once, logout, login and profile survive a reload", async () => {
  const { call, tab, records } = demo();
  const user = await register(call);
  assert.equal(user.role, "member");
  assert.ok(!records.get(storageKey).includes(account.password));
  await call("/me/profile", "PATCH", { name: "新昵称" });
  assert.equal((await tab("visitor")("/bootstrap")).viewer.name, "新昵称");
  await call("/me/password", "POST", {
    oldPassword: account.password,
    newPassword: "changed password",
  });
  await call("/auth/logout", "POST", {});
  await assert.rejects(call("/auth/login", "POST", account), /不正确/);
  const c = await call("/auth/password/reset-code", "POST", account);
  const reset = { ...account, challengeId: c.challengeId, code: c.demoCode };
  await assert.rejects(
    call("/auth/password/reset", "POST", { ...reset, code: "invalid" }),
    /验证码/,
  );
  await call("/auth/password/reset", "POST", reset);
  await assert.rejects(call("/auth/password/reset", "POST", reset), /验证码/);
  await call("/auth/login", "POST", account);
  assert.equal((await call("/me/profile")).name, "新昵称");
});
test("static payment QR is local, concurrent retries credit exactly once, ranking groups by account", async () => {
  const { call, events, tab } = demo();
  await register(call);
  const input = { requestKey: "same", amount: 1111, note: "再添一份" };
  assert.equal(paymentTarget, "https://cec1c.github.io/PurplePay/#demo-pay");
  const [first, retry] = await Promise.all([
    call("/orders", "POST", input),
    call("/orders", "POST", input),
  ]);
  assert.equal(first.id, retry.id);
  assert.match(first.qrUrl, /^data:image\/png;base64,/);
  const path = "/orders/" + first.id + "/demo-confirm";
  await assert.rejects(tab("another")(path, "POST", {}));
  await Promise.all([call(path, "POST", {}), call(path, "POST", {})]);
  assert.equal(events.at(-1).balance, 269161);
  assert.equal((await call("/ledger")).total, 9);
  assert.equal((await call("/me/orders")).rows[0].received, 1111);
  const next = await call("/orders", "POST", { ...input, requestKey: "next" });
  await call("/orders/" + next.id + "/demo-confirm", "POST", {});
  const row = (await call("/ledger?sort=cumulative")).rows.find(
    (g) => g.name === account.name,
  );
  assert.equal(row.amount, 2222);
  assert.equal(row.count, 2);
});
test("static role changes, disabling and kicking invalidate the right tab sessions", async () => {
  const { call, tab } = demo();
  const { id } = await register(call);
  const admin = tab("operator");
  await admin("/auth/demo", "POST", { role: "admin" });
  const change = (action, payload) =>
    admin("/admin/members/" + action, "POST", { id, ...payload });
  await change("role", { role: "admin" });
  assert.equal((await call("/bootstrap")).viewer.role, "admin");
  await change("role", { role: "member" });
  await change("kick", {});
  assert.equal((await call("/bootstrap")).viewer.authenticated, false);
  await call("/auth/login", "POST", account);
  await change("status", { disabled: true });
  await assert.rejects(call("/auth/login", "POST", account), /禁用/);
  assert.equal((await admin("/admin/members?q=disabled")).rows[0].id, id);
  await change("status", { disabled: false });
  await call("/auth/login", "POST", account);
  assert.equal((await call("/bootstrap")).viewer.role, "member");
});
test("static reconciliation supports restore, order, local and anonymous attribution with no duplicate credit", async () => {
  for (const mode of ["order", "forum", "anonymous"]) {
    const { call } = demo();
    await call("/auth/demo", "POST", { role: "admin" });
    const path = "/admin/unmatched-credits";
    const { rows, summary, forumUsers } = await call(path);
    assert.equal(summary.pendingCount, 2);
    assert.equal(summary.autoMatchedCount, 1);
    const entry = rows[0];
    const route = path + "/" + entry.ledgerEntryId;
    assert.equal(
      (await call(route + "/ignore", "POST", {})).summary.ignoredCount,
      1,
    );
    await call(route + "/restore", "POST", {});
    const input = {
      mode,
      orderId: entry.recommendedOrderId,
      ...(mode === "forum" ? { donorId: forumUsers[0].id } : {}),
    };
    const result = await call(route + "/settle", "POST", input);
    assert.equal(result.summary.pendingCount, 1);
    assert.equal(result.settledAmount, 5000);
    await assert.rejects(call(route + "/settle", "POST", input));
    assert.equal((await call("/pool")).balance, 273050);
    assert.equal(
      (await call("/ledger")).rows[0].anonymous,
      Number(mode === "anonymous"),
    );
  }
});

test("static orders expire without credit, rejected avatars and failed writes never change the ledger", async () => {
  const { call, records, events } = demo();
  await register(call);
  const order = await call("/orders", "POST", {
    amount: 300,
    requestKey: "old",
  });
  const state = JSON.parse(records.get(storageKey));
  state.orders[0].expires = Date.now() - 1000;
  records.set(storageKey, JSON.stringify(state));
  await assert.rejects(
    call("/orders/" + order.id + "/demo-confirm", "POST", {}),
    /过期/,
  );
  const avatar = new FormData();
  avatar.set(
    "avatar",
    new File(["<svg/>"], "test.svg", { type: "image/svg+xml" }),
  );
  await assert.rejects(call("/me/avatar", "POST", avatar), /PNG/);
  const before = records.get(storageKey);
  const blocked = createMockServer(
    {
      getItem: () => before,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    },
    "visitor",
    () => assert.fail("uncommitted state must never be broadcast"),
  );
  await assert.rejects(
    blocked("/me/profile", "PATCH", { name: "未保存" }),
    /存储空间/,
  );
  assert.equal(records.get(storageKey), before);
  assert.equal(events.at(-1).balance, 268050);
  assert.equal((await call("/me/profile")).avatarUrl, null);
});

test("demo fluid defaults, strict updates, revisions and broadcasts survive reloading", async () => {
  const { call, tab, records, events } = demo();
  const boot = await call("/bootstrap");
  const defaults = {
    fluidEngine: "endoh",
    fluidTimeScale: 100,
    fluidFineness: 1000,
    fluidViscosity: 0.35,
    fluidSpoutHeight: 115,
  };
  const config = {
    fluidEngine: "classic",
    fluidTimeScale: 150,
    fluidFineness: 1400,
    fluidViscosity: 1.25,
    fluidSpoutHeight: 145,
  };
  for (const [key, value] of Object.entries(defaults))
    assert.equal(boot.project[key], value);
  const save = (next) => call("/admin/project", "PATCH", next);
  await assert.rejects(save(boot.project), /管理员/);
  await call("/auth/demo", "POST", { role: "admin" });
  const snapshot = records.get(storageKey);
  const count = events.length;
  for (const bad of [
    { fluidEngine: "test" },
    { fluidEngine: false },
    { fluidFineness: "500" },
    { fluidTimeScale: 14 },
    { fluidTimeScale: 151 },
    { fluidTimeScale: 55.5 },
    { fluidViscosity: Infinity },
    { fluidViscosity: "1" },
    { fluidSpoutHeight: 160 },
    { fluidSpoutHeight: null },
  ])
    await assert.rejects(save({ ...boot.project, ...bad }), /流体/);
  assert.equal(records.get(storageKey), snapshot);
  assert.equal(events.length, count);
  const saved = await save({
    ...boot.project,
    ...config,
    fluidViscosity: 1.247,
  });
  assert.deepEqual(saved, events.at(-1));
  assert.equal(saved.project.revision, boot.project.revision + 1);
  await assert.rejects(save(boot.project), /刷新/);
  const old = { ...saved.project };
  for (const key of Object.keys(config)) delete old[key];
  const legacy = await save(old);
  const refreshed = await tab("visitor")("/bootstrap");
  const remote = await tab("observer")("/pool");
  for (const view of [saved, legacy, refreshed, remote, events.at(-1)]) {
    for (const [key, value] of Object.entries(config))
      assert.equal(view.project[key], value);
    assert.equal(view.balance, boot.balance);
  }
  assert.deepEqual(JSON.parse(records.get(storageKey)).project, remote.project);
  const slow = await save({ ...remote.project, fluidTimeScale: 15 });
  assert.equal(slow.project.fluidTimeScale, 15);
  assert.equal((await tab("visitor")("/bootstrap")).project.fluidTimeScale, 15);
});
test("quick pours use the shared demo pool and cannot set arbitrary amounts", async () => {
  const { call, tab, events } = demo();
  const initial = await call("/bootstrap");
  const pour = (amount) => call("/demo/inject", "POST", { amount });
  for (const bad of [0, "1000", 2500, -1, null])
    await assert.rejects(pour(bad));
  assert.equal(events.length, 0);
  await Promise.all(
    [1000, 5000, 20000].map(async (value) =>
      assert.equal((await pour(value)).received, value),
    ),
  );
  const after = await tab("viewer")("/pool");
  assert.equal(after.balance, initial.balance + 26000);
  assert.equal(after.contributions, initial.contributions + 3);
  assert.equal(after.project.revision, initial.project.revision);
  assert.deepEqual(after, events.at(-1));
});
