import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHmac, createHash, randomUUID } from "node:crypto";
import { PerPayClient, orderSnapshot } from "../server/perpay.mjs";

test("PerPay HTTP adapter sends exact signed body, preserves retry key, validates checkout origin", async () => {
  const secret = Buffer.alloc(32, 23),
    requests = [];
  let origin;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const headers = req.headers;
    const material = [
      "PERPAY-HMAC-SHA256",
      "v1",
      req.method,
      req.url,
      headers["x-perpay-timestamp"],
      headers["x-perpay-nonce"],
      headers["x-perpay-client-id"],
      createHash("sha256").update(bytes).digest("hex"),
    ].join("\n");
    const expected = createHmac("sha256", secret)
      .update(material)
      .digest("hex");
    if (headers["x-perpay-signature"] !== expected) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end('{"error":{"code":"invalid_signature"}}');
      return;
    }
    requests.push({
      request: bytes.toString(),
      nonce: headers["x-perpay-nonce"],
    });
    const input = JSON.parse(bytes);
    res.writeHead(201, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        data: {
          order_id: randomUUID(),
          merchant_order_no: input.merchant_order_no,
          currency: "CNY",
          requested_amount_cents: input.amount_cents,
          payable_amount_cents: input.amount_cents + 1,
          received_amount_cents: null,
          version: 1,
          payment: { status: "UNPAID" },
          refund: { status: "NONE" },
          checkout: {
            checkout_url: origin + "/checkout/pct1_" + "z".repeat(43),
            status: "OPEN",
            expires_at: new Date(Date.now() + 60000).toISOString(),
          },
        },
      }),
    );
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const client = new PerPayClient({
      url: origin,
      clientId: "purplepay",
      secret: secret.toString("base64url"),
    });
    const input = {
      merchant_order_no: randomUUID(),
      idempotency_key: randomUUID(),
      amount_cents: 1234,
      product_name: "开源社区共建计划",
      note: "中文签名逐字节核验",
    };
    const order = await client.createOrder(input);
    await client.createOrder(input);
    assert.equal(requests[0].request, requests[1].request);
    assert.notEqual(requests[0].nonce, requests[1].nonce);
    assert.equal(orderSnapshot(order, origin).payable_amount_cents, 1235);
    assert.equal(
      orderSnapshot(
        {
          ...order,
          received_amount_cents: 1235,
          payment: { status: "CONFIRMED", basis: "INFERRED" },
        },
        origin,
      ).payment_basis,
      "INFERRED",
    );
    assert.equal(
      orderSnapshot(
        {
          ...order,
          received_amount_cents: 1200,
          payment: { status: "CONFIRMED", basis: "MANUAL" },
        },
        origin,
      ).payment_basis,
      "MANUAL",
    );
    assert.throws(
      () =>
        orderSnapshot(
          {
            ...order,
            checkout: {
              checkout_url:
                "https://evil.example/checkout/pct1_" + "z".repeat(43),
            },
          },
          origin,
        ),
      /来源/,
    );
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
});

test("checkout JSON enforces a streaming byte cap, cancels on overflow and discards errors", async () => {
  const { checkoutData } = await import("../server/perpay.mjs");
  let cancelled = false,
    reads = 0;
  const source = new ReadableStream(
    {
      pull(c) {
        reads++;
        c.enqueue(new TextEncoder().encode("字".repeat(6000)));
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  const opts = { headers: { "Content-Type": "application/json" } };
  await assert.rejects(
    checkoutData("unused", async () => new Response(source, opts)),
    { status: 502 },
  );
  assert.ok(cancelled);
  assert.equal(reads, 2);
  const json = JSON.stringify({ data: { ok: true } });
  assert.deepEqual(
    await checkoutData(
      "unused",
      async () => new Response(json.padEnd(32000), opts),
    ),
    { ok: true },
  );
  for (const response of [
    new Response("never disclose", opts),
    new Response("never disclose", { ...opts, status: 403 }),
  ]) {
    await assert.rejects(
      checkoutData("unused", async () => response),
      (e) =>
        e.status === 502 &&
        !e.message.includes("never disclose") &&
        Boolean(e.trace),
    );
  }
});
