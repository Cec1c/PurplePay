import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.mjs";

function pending(store, session = store.createSession(), amount = 1000) {
  const order = store.prepare(
    session,
    { amount, note: "共同守护", requestKey: randomUUID() },
    { demo: true },
  );
  return {
    session,
    order,
    snapshot: {
      order_id: randomUUID(),
      merchant_order_no: order.id,
      currency: "CNY",
      requested_amount_cents: amount,
      payable_amount_cents: amount + 3,
      received_amount_cents: null,
      payment_status: "UNPAID",
      refund_status: "NONE",
      version: 1,
    },
  };
}
test("ledger credits actual payable cents once, rejects mismatches, handles dispute and out of order", () => {
  const store = new Store(":memory:", "live");
  try {
    const { snapshot } = pending(store);
    store.apply(snapshot);
    const paid = {
      ...snapshot,
      payment_status: "CONFIRMED",
      received_amount_cents: 1003,
      version: 2,
    };
    assert.throws(
      () => store.apply({ ...paid, received_amount_cents: 1000 }),
      /金额/,
    );
    assert.equal(store.summary().balance, 0);
    store.apply(paid, { id: "event-1", digest: "digest-1" });
    store.apply(paid, { id: "event-1", digest: "digest-1" });
    store.apply(paid, { id: "event-2", digest: "digest-2" });
    assert.equal(store.summary().balance, 1003);
    assert.equal(store.summary().contributions, 1);
    assert.throws(
      () => store.apply(paid, { id: "event-1", digest: "tampered" }),
      /正文/,
    );
    assert.throws(
      () => store.apply({ ...paid, payment_status: "DISPUTED" }),
      /版本/,
    );
    assert.throws(
      () => store.apply({ ...paid, order_id: randomUUID() }),
      /编号/,
    );
    store.apply({ ...paid, payment_status: "DISPUTED", version: 3 });
    assert.equal(store.summary().balance, 0);
    store.apply(paid);
    assert.equal(store.summary().balance, 0);
    store.apply({ ...paid, version: 4 });
    assert.equal(store.summary().balance, 1003);
    assert.equal(
      store.summary().raised - store.summary().withdrawn,
      store.summary().balance,
    );
  } finally {
    store.close();
  }
});
test("receipt and balance deduction are atomic, idempotent and reject overdraft", () => {
  const store = new Store(":memory:");
  try {
    const session = store.identity(
      store.createSession(),
      "a",
      "管理员",
      "admin",
    );
    const original = store.summary().balance;
    const input = {
      amount: 10000,
      title: "测试凭证",
      description: "合成的验收支出",
      category: "基础设施",
      requestKey: randomUUID(),
    };
    const file = {
      originalname: "receipt.pdf",
      mimetype: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 fixture"),
    };
    const id = store.withdraw(session, input, file);
    assert.equal(store.withdraw(session, input, file), id);
    assert.equal(store.summary().balance, original - 10000);
    assert.throws(
      () => store.withdraw(session, { ...input, amount: 10001 }, file),
      /不一致/,
    );
    assert.throws(
      () =>
        store.withdraw(
          session,
          { ...input, amount: original, requestKey: randomUUID() },
          file,
        ),
      /余额不足/,
    );
    assert.equal(store.receipts().length, 3);
    assert.equal(store.db.prepare("SELECT count(*) n FROM audit").get().n, 1);
    assert.equal(
      store.summary().balance,
      store.summary().raised - store.summary().withdrawn,
    );
  } finally {
    store.close();
  }
});
test("order idempotency freezes payload and session login never transfers another account orders", () => {
  const store = new Store(":memory:", "live");
  try {
    const guest = store.createSession(),
      input = { amount: 500, note: "", requestKey: randomUUID() };
    const first = store.prepare(guest, input, { demo: true });
    assert.equal(store.prepare(guest, input, { demo: true }).id, first.id);
    assert.throws(
      () => store.prepare(guest, { ...input, amount: 600 }, { demo: true }),
      /固定/,
    );
    const alice = store.identity(guest, "alice", "Alice", "member");
    assert.equal(store.order(first.id).user_id, "alice");
    const bob = store.identity(alice, "bob", "Bob", "member");
    assert.equal(store.order(first.id).user_id, "alice");
    assert.notEqual(store.order(first.id).session_id, bob.id);
    assert.equal(store.session(alice.id), undefined);
  } finally {
    store.close();
  }
});
test("database restart preserves confirmations, quotas, and mode boundaries", () => {
  const directory = mkdtempSync(join(tmpdir(), "purplepay-test-")),
    file = join(directory, "test.sqlite");
  let store = new Store(file, "live");
  try {
    const { snapshot } = pending(store);
    const paid = {
      ...snapshot,
      version: 2,
      payment_status: "CONFIRMED",
      received_amount_cents: 1003,
    };
    store.apply(paid, { id: "repeat", digest: "same" });
    store.rate("source", 1, 60000);
    store.close();
    store = new Store(file, "live");
    store.apply(paid, { id: "repeat", digest: "same" });
    assert.equal(store.summary().balance, 1003);
    assert.throws(() => store.rate("source", 1, 60000), /频繁/);
    store.close();
    store = null;
    assert.throws(() => new Store(file, "demo"), /mode mismatch/);
  } finally {
    store?.close();
    /* The fixture DB is retained if Windows still holds a failed-constructor handle. */ try {
      rmSync(directory, { recursive: true });
    } catch {}
  }
});
test("project changes use revision checks and do not mutate the ledger", () => {
  const store = new Store(":memory:");
  try {
    const before = store.summary(),
      p = before.project;
    const result = store.updateProject(
      { name: "Admin" },
      { ...p, goal: 20000000 },
    );
    assert.equal(result.revision, 2);
    assert.equal(store.summary().balance, before.balance);
    assert.throws(() => store.updateProject({ name: "Admin" }, p), /已被更新/);
  } finally {
    store.close();
  }
});

test("cumulative ranking follows immutable account identity, keeps anonymous orders separate and excludes disputes", () => {
  const store = new Store(":memory:", "live");
  try {
    const pay = (session, amount) => {
      const result = pending(store, session, amount);
      result.paid = {
        ...result.snapshot,
        payment_status: "CONFIRMED",
        received_amount_cents: amount + 3,
        version: 2,
      };
      store.apply(result.paid);
      return result;
    };
    const guest = store.createSession();
    const anonymous1 = pay(guest, 100),
      anonymous2 = pay(guest, 200);
    assert.notEqual(anonymous1.order.name, anonymous2.order.name);
    const alice = store.identity(guest, "alice", "同名冒险家", "member");
    assert.equal(store.order(anonymous1.order.id).donor_id, null);
    assert.equal(store.order(anonymous1.order.id).user_id, "alice");
    pay(alice, 1000);
    const renamedAlice = store.identity(
      alice,
      "alice",
      "改名后的冒险家",
      "member",
    );
    const secondAlice = pay(renamedAlice, 2000);
    const bob = store.identity(
      store.createSession(),
      "bob",
      "同名冒险家",
      "member",
    );
    pay(bob, 1500);
    store.apply(secondAlice.paid); // Duplicate callback cannot inflate the ranking.
    // Millisecond timestamps can tie; the later inserted donation owns the current display name.
    store.db
      .prepare("UPDATE orders SET created=? WHERE donor_id='alice'")
      .run(Date.now());
    let rank = store.ledger("donation", 1, "cumulative");
    assert.equal(rank.total, 4);
    assert.equal(rank.rows[0].amount, 3006);
    assert.equal(rank.rows[0].name, "改名后的冒险家");
    assert.equal(rank.rows[0].count, 2);
    assert.equal(rank.rows[1].amount, 1503);
    assert.deepEqual(
      rank.rows.filter((r) => r.anonymous).map((r) => r.count),
      [1, 1],
    );
    const rankingTotal = rank.rows.reduce((sum, r) => sum + r.amount, 0);
    assert.equal(rankingTotal, store.summary().raised);
    store.withdraw(
      { name: "管理员" },
      {
        amount: 100,
        title: "支出",
        description: "测试",
        category: "维护",
        requestKey: randomUUID(),
      },
      {
        originalname: "test.pdf",
        mimetype: "application/pdf",
        buffer: Buffer.from("%PDF-test"),
      },
    );
    assert.equal(store.donorRanking().rows[0].amount, 3006);
    store.apply({
      ...secondAlice.paid,
      payment_status: "DISPUTED",
      version: 3,
    });
    rank = store.donorRanking();
    assert.equal(rank.rows[0].amount, 1503);
    assert.equal(
      rank.rows.find((r) => r.name === "同名冒险家" && !r.anonymous).amount,
      1503,
    );
    assert.equal(
      rank.rows.reduce((sum, r) => sum + r.amount, 0),
      store.summary().raised,
    );
  } finally {
    store.close();
  }
});

test("ranking pagination is stable and anonymous attribution survives restart and login", () => {
  const directory = mkdtempSync(join(tmpdir(), "purplepay-ranking-")),
    file = join(directory, "test.sqlite");
  let store = new Store(file, "live");
  try {
    let anonId;
    for (let i = 0; i < 13; i++) {
      const { snapshot, session, order } = pending(store);
      store.apply({
        ...snapshot,
        payment_status: "CONFIRMED",
        received_amount_cents: 1003,
        version: 2,
      });
      if (!i) {
        anonId = order.id;
        store.identity(session, "member", "成员", "member");
      }
    }
    const first = store.donorRanking(1),
      second = store.donorRanking(2);
    assert.equal(first.total, 13);
    assert.equal(first.rows.length, 10);
    assert.equal(second.rows.length, 3);
    assert.equal(
      new Set([...first.rows, ...second.rows].map((r) => r.id)).size,
      13,
    );
    // Simulate a pre-attribution schema; anonymous display names keep historical donations independent.
    store.db.exec("ALTER TABLE orders DROP COLUMN donor_id");
    store.close();
    store = new Store(file, "live");
    assert.equal(store.order(anonId).donor_id, null);
    assert.equal(store.donorRanking().total, 13);
    assert.equal(store.summary().raised, 13 * 1003);
  } finally {
    store.close();
    rmSync(directory, { recursive: true });
  }
});
test("manual basis credits exact received cents while automatic basis still rejects mismatch", () => {
  const store = new Store(":memory:", "live");
  try {
    const admin = store.identity(
      store.createSession(),
      "forum:1",
      "Example",
      "admin",
    );
    const member = store.identity(
      store.createSession(),
      "forum:373",
      "黑沢花咲",
      "member",
    );
    const { order, snapshot } = pending(store, member, 5000);
    store.apply(snapshot);
    assert.throws(
      () =>
        store.apply({
          ...snapshot,
          payment_status: "CONFIRMED",
          payment_basis: "INFERRED",
          received_amount_cents: 5000,
          version: 2,
        }),
      /金额/,
    );
    store.apply({
      ...snapshot,
      payment_status: "CONFIRMED",
      payment_basis: "MANUAL",
      received_amount_cents: 5000,
      version: 2,
    });
    assert.equal(store.summary().balance, 5000);

    // Manually binding a second unmatched credit to the same forum user aggregates in donorRanking
    const planForum = store.prepareManualSettlement(admin, {
      ledgerEntryId: randomUUID(),
      amountCents: 10000,
      mode: "forum",
      donorId: "forum:373",
      note: "手动绑定测试",
    });
    store.apply({
      order_id: randomUUID(),
      merchant_order_no: planForum.order.id,
      currency: "CNY",
      requested_amount_cents: 10000,
      payable_amount_cents: 10001,
      received_amount_cents: 10000,
      payment_status: "CONFIRMED",
      payment_basis: "MANUAL",
      refund_status: "NONE",
      version: 1,
    });

    // Converting an unattributable credit as an independent anonymous donation stays separate
    const planAnon = store.prepareManualSettlement(admin, {
      ledgerEntryId: randomUUID(),
      amountCents: 8000,
      mode: "anonymous",
      note: "匿名入池",
    });
    store.apply({
      order_id: randomUUID(),
      merchant_order_no: planAnon.order.id,
      currency: "CNY",
      requested_amount_cents: 8000,
      payable_amount_cents: 8001,
      received_amount_cents: 8000,
      payment_status: "CONFIRMED",
      payment_basis: "MANUAL",
      refund_status: "NONE",
      version: 1,
    });

    assert.equal(store.summary().balance, 23000);
    assert.equal(store.summary().contributions, 3);
    const ranking = store.donorRanking(1);
    assert.equal(ranking.total, 2);
    assert.equal(ranking.rows[0].name, "黑沢花咲");
    assert.equal(ranking.rows[0].amount, 15000);
    assert.equal(ranking.rows[0].count, 2);
    assert.equal(ranking.rows[1].amount, 8000);
    assert.equal(ranking.rows[1].anonymous, 1);
  } finally {
    store.close();
  }
});
