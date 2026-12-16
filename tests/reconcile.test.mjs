import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "../server/store.mjs";
import { reconciler } from "../server/reconcile.mjs";
test("lost create response recovers using original merchant number and idempotency key without a browser", async () => {
  const store = new Store(":memory:", "live");
  const order = store.prepare(
    store.createSession(),
    { amount: 2000, note: "", requestKey: randomUUID() },
    { demo: false, publicUrl: "https://pool.example" },
  );
  let calls = 0,
    broadcasts = 0;
  const provider = {
    origin: "https://pay.example",
    async createOrder(request) {
      calls++;
      assert.deepEqual(request, order.request);
      return {
        order_id: randomUUID(),
        merchant_order_no: order.id,
        currency: "CNY",
        requested_amount_cents: 2000,
        payable_amount_cents: 2001,
        received_amount_cents: 2001,
        payment: { status: "CONFIRMED", basis: "INFERRED" },
        refund: { status: "NONE" },
        version: 2,
      };
    },
  };
  const worker = reconciler(
    { demo: false, perpay: {} },
    store,
    () => broadcasts++,
    provider,
  );
  try {
    await worker.tick();
    await worker.tick();
    assert.equal(calls, 1);
    assert.equal(broadcasts, 1);
    assert.equal(store.summary().balance, 2001);
  } finally {
    worker.stop();
    store.close();
  }
});
