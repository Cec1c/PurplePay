import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac, createHash } from "node:crypto";
import { Store } from "../server/store.mjs";
import { createApp } from "../server/app.mjs";
import { signRequest, verifyWebhook } from "../server/perpay.mjs";

const secret = Buffer.alloc(32, 17),
  keyId = randomUUID();
const cfg = {
  demo: true,
  mode: "demo",
  publicUrl: "http://127.0.0.1:5197",
  secret: "test-session-secret-is-long-enough-12345",
  adminKey: "administrator-key-with-32-characters",
  trustedProxies: [],
  perpay: null,
  webhookKeys: new Map([[keyId, secret]]),
  authMode: "both",
  forumUrl: "https://forum.example",
  ssoSecret: "sso-test-shared-secret-32-characters",
  forumAdminIds: [],
};
async function fixture(overrides = {}, provider) {
  const config = { ...cfg, ...overrides },
    store = new Store(":memory:", config.mode);
  const runtime = createApp(config, store, { provider });
  const server = runtime.app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  function client() {
    let cookie = "",
      csrf = "";
    return {
      async call(path, method = "GET", body, headers = {}) {
        const form = body instanceof FormData;
        const response = await fetch(base + path, {
          method,
          redirect: "manual",
          headers: {
            cookie,
            ...(method !== "GET"
              ? { origin: config.publicUrl, "x-csrf-token": csrf }
              : {}),
            ...(body !== undefined && !form
              ? { "content-type": "application/json" }
              : {}),
            ...headers,
          },
          body:
            body === undefined ? undefined : form ? body : JSON.stringify(body),
        });
        if (response.headers.get("set-cookie"))
          cookie = response.headers.get("set-cookie").split(";")[0];
        const isJson = response.headers.get("content-type")?.includes("json");
        const data = isJson ? await response.json() : await response.text();
        if (data.csrf) csrf = data.csrf;
        return { status: response.status, data, headers: response.headers };
      },
    };
  }
  return {
    config,
    store,
    base,
    client,
    close: async () => {
      runtime.close();
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
      store.close();
    },
  };
}
function signedEvent(order, changes = {}) {
  const event = {
    schema: "perpay:outbox-event:v2",
    event_id: randomUUID(),
    event_type: "PAYMENT_CONFIRMED",
    order_id: order.order_id,
    merchant_order_no: order.merchant_order_no,
    currency: "CNY",
    requested_amount_cents: 1000,
    payable_amount_cents: 1003,
    received_amount_cents: 1003,
    payment_status: "CONFIRMED",
    payment_basis: "INFERRED",
    refund_status: "NONE",
    order_version: 2,
    ...changes,
  };
  const body = Buffer.from(JSON.stringify(event)),
    timestamp = String(Date.now()),
    delivery = randomUUID();
  const material = [
    "perpay:webhook:v1",
    keyId,
    timestamp,
    delivery,
    event.event_id,
    "1",
    createHash("sha256").update(body).digest("hex"),
  ].join("\n");
  const headers = {
    "content-type": "application/json",
    "x-perpay-webhook-version": "1",
    "x-perpay-webhook-key-id": keyId,
    "x-perpay-webhook-timestamp": timestamp,
    "x-perpay-webhook-delivery-id": delivery,
    "x-perpay-webhook-event-id": event.event_id,
    "x-perpay-webhook-attempt": "1",
    "x-perpay-webhook-signature":
      "v1=" + createHmac("sha256", secret).update(material).digest("hex"),
  };
  return { event, body, headers };
}
test("PSM invite is server-assigned once per confirmed order and respects the project switch", async () => {
  const f = await fixture();
  try {
    f.store.setMeta("project", {
      ...f.store.getMeta("project"),
      flightEnabled: true,
    });
    const client = f.client();
    await client.call("/api/bootstrap");
    const order = await client.call("/api/orders", "POST", {
      amount: 50000,
      note: "",
      requestKey: randomUUID(),
      psmInvite: true,
    });
    assert.equal(order.data.psmInvite, false);
    const confirmed = await client.call(
      `/api/orders/${order.data.id}/demo-confirm`,
      "POST",
      {},
    );
    const expected =
      createHmac("sha256", cfg.secret)
        .update(`psm:${order.data.id}`)
        .digest()
        .readUInt32BE(0) /
        2 ** 32 <
      0.15;
    assert.equal(confirmed.data.psmInvite, expected);
    assert.equal(
      (await client.call(`/api/orders/${order.data.id}`)).data.psmInvite,
      expected,
    );
    f.store.setMeta("project", {
      ...f.store.getMeta("project"),
      flightEnabled: false,
    });
    assert.equal(
      (await client.call(`/api/orders/${order.data.id}`)).data.psmInvite,
      false,
    );
  } finally {
    await f.close();
  }
});

test("dashboard and page content require administrator access and preserve revision checks", async () => {
  const f = await fixture();
  try {
    const guest = f.client();
    const boot = await guest.call("/api/bootstrap");
    assert.equal(boot.data.project.flightEnabled ?? false, false);
    assert.equal((await guest.call("/api/admin/dashboard")).status, 403);
    const edit = {
      ...boot.data.project,
      intro: "一句简介",
      notice: "公告",
      about: "## 项目说明\n\n" + "一".repeat(12000) + "\n<script>test</script>",
      flightEnabled: true,
      paymentNoticeTitle: "付款前必读",
      paymentNoticeBody: "请按页面金额支付。\n这样做是为了去掉抽水。",
    };
    assert.equal(
      (await guest.call("/api/admin/project", "PATCH", edit)).status,
      403,
    );
    await guest.call("/api/auth/demo", "POST", { role: "member" });
    await guest.call("/api/bootstrap");
    assert.equal((await guest.call("/api/admin/dashboard")).status, 403);
    await guest.call("/api/auth/demo", "POST", { role: "admin" });
    await guest.call("/api/bootstrap");
    assert.equal((await guest.call("/api/admin/dashboard?days=7")).status, 200);
    assert.equal(
      (await guest.call("/api/admin/dashboard?days=365")).status,
      400,
    );
    assert.equal(
      (
        await guest.call("/api/admin/project", "PATCH", edit, {
          "x-csrf-token": "bad",
        })
      ).status,
      403,
    );
    const saved = await guest.call("/api/admin/project", "PATCH", edit);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.project.about, edit.about);
    assert.equal(saved.data.project.flightEnabled, true);
    assert.equal(
      saved.data.project.paymentNoticeTitle,
      edit.paymentNoticeTitle,
    );
    assert.equal(saved.data.project.paymentNoticeBody, edit.paymentNoticeBody);
    for (const invalid of [
      { paymentNoticeTitle: " " },
      { paymentNoticeBody: "" },
      { paymentNoticeBody: "a".repeat(2001) },
      { theme: "sepia" },
      { vessel: "klein" },
    ]) {
      assert.equal(
        (
          await guest.call("/api/admin/project", "PATCH", {
            ...saved.data.project,
            ...invalid,
          })
        ).status,
        400,
      );
    }
    assert.equal(
      (
        await guest.call("/api/admin/project", "PATCH", {
          ...saved.data.project,
          flightEnabled: "true",
        })
      ).status,
      400,
    );
    assert.equal(
      (await guest.call("/api/admin/project", "PATCH", edit)).status,
      409,
    );
    assert.equal(
      (
        await guest.call("/api/admin/project", "PATCH", {
          ...saved.data.project,
          about: "a".repeat(20001),
        })
      ).status,
      400,
    );
    const current = await guest.call("/api/bootstrap");
    assert.equal(current.data.project.notice, "公告");
    const clear = await guest.call("/api/admin/project", "PATCH", {
      ...saved.data.project,
      theme: "light",
      vessel: "coffee",
      intro: "",
      notice: "",
      about: "",
      flightEnabled: false,
    });
    assert.equal(clear.data.project.about, "");
    assert.equal(clear.data.project.flightEnabled, false);
    assert.equal(clear.data.project.theme, "light");
    assert.equal(clear.data.project.vessel, "coffee");
    const afterAppearance = await guest.call("/api/bootstrap");
    assert.equal(afterAppearance.data.project.theme, "light");
    assert.equal(afterAppearance.data.project.vessel, "coffee");
  } finally {
    await f.close();
  }
});

test("guest ordering, owner isolation, CSRF, demo confirmation, protected receipts and administrator writes", async () => {
  const f = await fixture();
  try {
    const a = f.client(),
      b = f.client();
    const boot = await a.call("/api/bootstrap");
    await b.call("/api/bootstrap");
    assert.equal(boot.data.balance, 3684000);
    assert.match(boot.data.viewer.name, /^热心支持者——\d{10}$/);
    const input = { amount: 5000, note: "集成测试", requestKey: randomUUID() };
    assert.equal(
      (
        await a.call("/api/orders", "POST", input, {
          origin: "https://evil.example",
        })
      ).status,
      403,
    );
    assert.equal(
      (await a.call("/api/orders", "POST", input, { "x-csrf-token": "bad" }))
        .status,
      403,
    );
    assert.equal(
      (await a.call("/api/orders", "POST", { ...input, amount: 1.1 })).status,
      400,
    );
    const created = await a.call("/api/orders", "POST", input);
    assert.equal(created.status, 201);
    assert.equal((await b.call(`/api/orders/${created.data.id}`)).status, 404);
    assert.equal((await a.call(created.data.qrUrl)).status, 200);
    const confirmed = await a.call(
      `/api/orders/${created.data.id}/demo-confirm`,
      "POST",
      {},
    );
    assert.equal(confirmed.data.status, "confirmed");
    await a.call(`/api/orders/${created.data.id}/demo-confirm`, "POST", {});
    assert.equal(
      (await a.call("/api/pool")).data.balance,
      boot.data.balance + 5000,
    );
    assert.equal((await a.call(created.data.qrUrl)).status, 410);
    assert.equal(
      (await a.call("/api/receipts/receipt-demo-1/file")).status,
      401,
    );
    assert.equal(
      (await a.call("/api/admin/project", "PATCH", boot.data.project)).status,
      403,
    );
    await a.call("/api/auth/demo", "POST", { role: "member" });
    await a.call("/api/bootstrap");
    assert.equal(
      (await a.call("/api/receipts/receipt-demo-1/file")).status,
      200,
    );
    assert.equal((await a.call("/api/me/orders")).data.rows.length, 1);
    await a.call("/api/auth/demo", "POST", { role: "admin" });
    const adminBoot = await a.call("/api/bootstrap");
    const form = new FormData();
    form.append("amount", "1200");
    form.append("title", "本地测试取用");
    form.append("description", "仅为合成流程验收");
    form.append("category", "基础设施");
    form.append("requestKey", randomUUID());
    form.append(
      "receipt",
      new Blob([Buffer.from("%PDF-1.4\n%%EOF")], { type: "application/pdf" }),
      "receipt.pdf",
    );
    const withdrawal = await a.call("/api/admin/withdrawals", "POST", form);
    assert.equal(withdrawal.status, 201, JSON.stringify(withdrawal.data));
    assert.equal(withdrawal.data.balance, adminBoot.data.balance - 1200);
    assert.equal(
      (await a.call("/api/admin/withdrawals", "POST", form)).data.balance,
      withdrawal.data.balance,
    );
    assert.equal((await a.call("/api/admin/audit")).data.rows.length, 1);
  } finally {
    await f.close();
  }
});
test("signed callbacks require exact bytes and ACK; forged, duplicate and stale versions cannot inflate funds", async () => {
  let snapshot;
  const provider = {
    origin: "https://perpay.example",
    async createOrder(payload) {
      snapshot = {
        order_id: randomUUID(),
        merchant_order_no: payload.merchant_order_no,
        currency: "CNY",
        requested_amount_cents: payload.amount_cents,
        payable_amount_cents: payload.amount_cents + 3,
        received_amount_cents: null,
        version: 1,
        payment: { status: "UNPAID" },
        refund: { status: "NONE" },
        checkout: {
          status: "OPEN",
          expires_at: new Date(Date.now() + 600000).toISOString(),
          checkout_url:
            "https://perpay.example/checkout/pct1_" + "a".repeat(43),
        },
      };
      return snapshot;
    },
  };
  const f = await fixture({ demo: false, mode: "live" }, provider);
  try {
    const c = f.client();
    await c.call("/api/bootstrap");
    const order = await c.call("/api/orders", "POST", {
      amount: 1000,
      note: "",
      requestKey: randomUUID(),
    });
    assert.equal(order.status, 201);
    assert.equal(order.data.payable, 1003);
    assert.equal(
      (await c.call(`/api/orders/${order.data.id}/demo-confirm`, "POST", {}))
        .status,
      404,
    );
    const signed = signedEvent(snapshot);
    const bad = await fetch(f.base + "/webhooks/perpay", {
      method: "POST",
      headers: signed.headers,
      body: Buffer.concat([signed.body, Buffer.from(" ")]),
    });
    assert.equal(bad.status, 401);
    for (let n = 0; n < 2; n++) {
      const response = await fetch(f.base + "/webhooks/perpay", {
        method: "POST",
        headers: signed.headers,
        body: signed.body,
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        schema: "perpay:webhook-ack:v1",
        ack: true,
        event_id: signed.event.event_id,
        delivery_id: signed.headers["x-perpay-webhook-delivery-id"],
      });
    }
    assert.equal((await c.call("/api/pool")).data.balance, 1003);
    const ranking = await c.call("/api/ledger?sort=cumulative");
    assert.equal(ranking.status, 200);
    assert.equal(ranking.data.total, 1);
    assert.equal(ranking.data.rows[0].amount, 1003);
    assert.equal(ranking.data.rows[0].count, 1);
    assert.equal(ranking.data.rows[0].anonymous, 1);
    assert.equal("donor_id" in ranking.data.rows[0], false);
    const dispute = signedEvent(snapshot, {
      event_type: "PAYMENT_DISPUTED",
      payment_status: "DISPUTED",
      order_version: 3,
    });
    await fetch(f.base + "/webhooks/perpay", {
      method: "POST",
      headers: dispute.headers,
      body: dispute.body,
    });
    const stale = signedEvent(snapshot);
    await fetch(f.base + "/webhooks/perpay", {
      method: "POST",
      headers: stale.headers,
      body: stale.body,
    });
    assert.equal((await c.call("/api/pool")).data.balance, 0);
    assert.equal((await c.call("/api/ledger?sort=cumulative")).data.total, 0);
    assert.equal(
      (await c.call(`/api/orders/${order.data.id}`)).data.status,
      "review",
    );
    const headers = new Headers(signed.headers);
    headers.set("x-perpay-webhook-timestamp", String(Date.now() - 600001));
    assert.throws(
      () => verifyWebhook(headers, signed.body, new Map([[keyId, secret]])),
      /时间偏差/,
    );
  } finally {
    await f.close();
  }
});
test("IP quota ignores forged proxy headers and persists across anonymous sessions", async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 6; i++) {
      const c = f.client();
      await c.call("/api/bootstrap");
      const r = await c.call(
        "/api/orders",
        "POST",
        { amount: 100, note: "", requestKey: randomUUID() },
        { "x-forwarded-for": `198.51.100.${i + 1}` },
      );
      assert.equal(r.status, i === 5 ? 429 : 201);
    }
  } finally {
    await f.close();
  }
});
test("forum ticket binds audience, browser state, signature and nonce; role comes from local allowlist", async () => {
  const f = await fixture();
  try {
    const c = f.client();
    await c.call("/api/bootstrap");
    const start = await c.call("/api/auth/forum/start");
    const state = new URL(start.headers.get("location")).searchParams.get(
      "state",
    );
    const claims = {
      iss: cfg.forumUrl,
      aud: cfg.publicUrl,
      sub: "12",
      name: "论坛冒险家",
      role: "admin",
      forum_admin: true,
      avatar: "a".repeat(32) + ".png",
      state,
      nonce: "n".repeat(32),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60,
    };
    const make = (value) => {
      const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
      return (
        payload +
        "." +
        createHmac("sha256", cfg.ssoSecret).update(payload).digest("base64url")
      );
    };
    assert.equal(
      (
        await c.call(
          "/api/auth/forum/callback?ticket=" +
            make({ ...claims, aud: "https://evil.example" }),
        )
      ).status,
      401,
    );
    const other = f.client();
    await other.call("/api/bootstrap");
    assert.equal(
      (await other.call("/api/auth/forum/callback?ticket=" + make(claims)))
        .status,
      401,
    );
    assert.equal(
      (await c.call("/api/auth/forum/callback?ticket=" + make(claims))).status,
      302,
    );
    const boot = await c.call("/api/bootstrap");
    assert.equal(boot.data.viewer.name, claims.name);
    assert.equal(boot.data.viewer.role, "member");
    assert.equal(boot.data.viewer.forumAdmin, true);
    assert.equal(
      boot.data.viewer.avatarUrl,
      cfg.forumUrl + "/avatars/" + claims.avatar,
    );
    assert.equal((await c.call("/api/admin/dashboard")).status, 403);
    assert.equal(
      (await c.call("/api/auth/forum/callback?ticket=" + make(claims))).status,
      401,
    );
    assert.equal(
      (await c.call("/api/auth/admin", "POST", { key: cfg.adminKey })).status,
      200,
    );
    const elevated = (await c.call("/api/bootstrap")).data;
    assert.equal(elevated.viewer.role, "admin");
    assert.equal(elevated.viewer.name, claims.name);
    assert.equal(elevated.viewer.avatarUrl, boot.data.viewer.avatarUrl);
    assert.equal(elevated.viewer.forumAdmin, true);
    assert.equal((await c.call("/api/admin/dashboard")).status, 200);
  } finally {
    await f.close();
  }
});

test("SSO avatars accept only forum filenames, refresh profile images and never identify anonymous donations", async () => {
  const f = await fixture();
  try {
    const c = f.client();
    await c.call("/api/bootstrap");
    const donate = async () => {
      const created = await c.call("/api/orders", "POST", {
        amount: 100,
        note: "",
        requestKey: randomUUID(),
      });
      assert.equal(created.status, 201);
      await c.call(`/api/orders/${created.data.id}/demo-confirm`, "POST", {});
      return created.data.id;
    };
    const anonymous = await donate();
    async function login(avatar, forumAdmin) {
      const start = await c.call("/api/auth/forum/start");
      const state = new URL(start.headers.get("location")).searchParams.get(
        "state",
      );
      const claims = {
        iss: cfg.forumUrl,
        aud: cfg.publicUrl,
        sub: "27",
        name: "头像测试",
        avatar,
        forum_admin: forumAdmin,
        state,
        nonce: randomUUID().replaceAll("-", ""),
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60,
      };
      const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const signature = createHmac("sha256", cfg.ssoSecret)
        .update(payload)
        .digest("base64url");
      assert.equal(
        (
          await c.call(
            `/api/auth/forum/callback?ticket=${payload}.${signature}`,
          )
        ).status,
        302,
      );
      return (await c.call("/api/bootstrap")).data;
    }
    const avatar = "b".repeat(32) + ".png";
    const boot = await login(avatar, true);
    assert.equal(boot.viewer.avatarUrl, `${cfg.forumUrl}/avatars/${avatar}`);
    const named = await donate();
    const latest = (await c.call("/api/ledger")).data.rows;
    assert.equal(
      latest.find((r) => r.reference.startsWith(`order:${anonymous}:`))
        .avatarUrl,
      null,
    );
    assert.equal(
      latest.find((r) => r.reference.startsWith(`order:${named}:`)).avatarUrl,
      boot.viewer.avatarUrl,
    );
    const ranking = (await c.call("/api/ledger?sort=cumulative")).data;
    const lastPage = (
      await c.call(
        `/api/ledger?sort=cumulative&page=${Math.ceil(ranking.total / 10)}`,
      )
    ).data;
    assert.equal(
      [...ranking.rows, ...lastPage.rows].find((r) => r.id === named).avatarUrl,
      boot.viewer.avatarUrl,
    );
    for (const bad of [
      "https://evil.example/avatar.png",
      "../secret.png",
      "a.png?track=1",
      undefined,
    ]) {
      const next = await login(bad, "true");
      assert.equal(next.viewer.avatarUrl, null);
      assert.equal(next.viewer.forumAdmin, false);
      assert.equal(f.store.donorAvatar({ id: named }, "cumulative"), null);
    }
  } finally {
    await f.close();
  }
});
test("forum grants follow only the selected UID through duplicate names, renames and first login", async () => {
  const f = await fixture();
  try {
    const adminClient = f.client(),
      memberClient = f.client(),
      pendingClient = f.client(),
      uidClient = f.client();
    await adminClient.call("/api/bootstrap");
    await memberClient.call("/api/bootstrap");
    await pendingClient.call("/api/bootstrap");
    await uidClient.call("/api/bootstrap");
    assert.equal((await memberClient.call("/api/admin/members")).status, 403);

    async function ssoLogin(client, sub, name, forumAdmin = false) {
      const start = await client.call("/api/auth/forum/start");
      const state = new URL(start.headers.get("location")).searchParams.get(
        "state",
      );
      const claims = {
        iss: cfg.forumUrl,
        aud: cfg.publicUrl,
        sub,
        name,
        forum_admin: forumAdmin,
        state,
        nonce: randomUUID().replaceAll("-", ""),
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60,
      };
      const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const signature = createHmac("sha256", cfg.ssoSecret)
        .update(payload)
        .digest("base64url");
      assert.equal(
        (
          await client.call(
            `/api/auth/forum/callback?ticket=${payload}.${signature}`,
          )
        ).status,
        302,
      );
      return (await client.call("/api/bootstrap")).data;
    }

    await ssoLogin(adminClient, "10", "ExampleAdmin", true);
    await adminClient.call("/api/auth/admin", "POST", { key: cfg.adminKey });
    await adminClient.call("/api/bootstrap");

    // 1. Existing logged-in member granted admin immediately elevates their active session
    const initialMember = await ssoLogin(memberClient, "42", "星野旅人", false);
    assert.equal(initialMember.viewer.role, "member");
    assert.equal((await memberClient.call("/api/admin/dashboard")).status, 403);

    // Display names can be reassigned. Neither collisions nor renames confer access.
    await ssoLogin(pendingClient, "77", "星野旅人");
    const grant = (target) =>
      adminClient.call("/api/admin/members", "POST", { target });
    for (const target of [
      "星野旅人",
      "未登录伙伴",
      "pending:77",
      "#88",
      "forum:abc",
    ])
      assert.equal((await grant(target)).status, 400);
    const granted = await adminClient.call("/api/admin/members", "POST", {
      target: "forum:42",
    });
    assert.equal(granted.status, 200);
    assert.equal(
      granted.data.rows.find((r) => r.id === "forum:42")?.role,
      "admin",
    );
    const refreshedMember = (await memberClient.call("/api/bootstrap")).data;
    assert.equal(refreshedMember.viewer.role, "admin");
    assert.equal((await memberClient.call("/api/admin/dashboard")).status, 200);

    // Self-revocation is blocked
    assert.equal(
      (
        await memberClient.call("/api/admin/members/revoke", "POST", {
          id: "forum:42",
        })
      ).status,
      409,
    );

    assert.equal(
      (await pendingClient.call("/api/bootstrap")).data.viewer.role,
      "member",
    );
    assert.equal(
      (await ssoLogin(memberClient, "42", "新昵称")).viewer.role,
      "admin",
    );
    assert.equal(
      (await ssoLogin(pendingClient, "77", "88")).viewer.role,
      "member",
    );
    const before = await grant("88");
    assert.equal(before.status, 200);
    assert.ok(
      before.data.rows.find((row) => row.id === "forum:88" && row.pending),
    );
    assert.equal(
      (await pendingClient.call("/api/bootstrap")).data.viewer.role,
      "member",
    );
    assert.equal(
      (await ssoLogin(uidClient, "88", "新昵称")).viewer.role,
      "admin",
    );
    f.config.forumAdminIds.push("88");
    assert.equal(
      (
        await adminClient.call("/api/admin/members/revoke", "POST", {
          id: "forum:88",
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await adminClient.call("/api/admin/members/role", "POST", {
          id: "forum:88",
          role: "member",
        })
      ).status,
      409,
    );
    // 4. Revoking admin immediately downgrades active sessions
    const revoked = await adminClient.call(
      "/api/admin/members/revoke",
      "POST",
      { id: "forum:42" },
    );
    assert.equal(revoked.status, 200);
    assert.equal(
      revoked.data.rows.find((r) => r.id === "forum:42")?.role,
      "member",
    );
    assert.equal(
      (await memberClient.call("/api/bootstrap")).data.viewer.role,
      "member",
    );
    assert.equal((await memberClient.call("/api/admin/dashboard")).status, 403);
  } finally {
    await f.close();
  }
});
test("request signature follows PerPay v1 seconds nonce and body digest protocol", () => {
  const body = Buffer.from('{"amount_cents":1000}'),
    nonce = Buffer.alloc(32, 9).toString("base64url");
  const headers = signRequest(
    secret,
    "purplepay",
    "POST",
    "/api/v1/orders",
    body,
    2000000000123,
    nonce,
  );
  const canonical = [
    "PERPAY-HMAC-SHA256",
    "v1",
    "POST",
    "/api/v1/orders",
    "2000000000",
    nonce,
    "purplepay",
    createHash("sha256").update(body).digest("hex"),
  ].join("\n");
  assert.equal(
    headers["x-perpay-signature"],
    createHmac("sha256", secret).update(canonical).digest("hex"),
  );
  assert.equal(headers["x-perpay-timestamp"], "2000000000");
});
test("suspected credits auto-match forum orders, support manual forum or anonymous attribution, and filter non-QR transfers", async () => {
  const perpayOrders = new Map();
  const unmatched = new Map();
  const settlements = [];
  const providerOrigin = "http://127.0.0.1:5199";
  const mockProvider = {
    origin: providerOrigin,
    async createOrder(req) {
      const existing = [...perpayOrders.values()].find(
        (o) => o.merchant_order_no === req.merchant_order_no,
      );
      if (existing) return existing;
      const order = {
        order_id: randomUUID(),
        merchant_order_no: req.merchant_order_no,
        currency: "CNY",
        requested_amount_cents: req.amount_cents,
        payable_amount_cents: req.amount_cents + 1,
        received_amount_cents: null,
        payment: { status: "UNPAID", basis: "NONE" },
        refund: { status: "NONE" },
        version: 1,
        checkout: {
          status: "OPEN",
          checkout_url: `${providerOrigin}/checkout/pct1_${"a".repeat(43)}`,
          expires_at: new Date(Date.now() + 600000).toISOString(),
        },
      };
      perpayOrders.set(order.order_id, order);
      return order;
    },
    async closeOrder(id) {
      const order = perpayOrders.get(id);
      assert.ok(order);
      order.checkout.status = "CLOSED";
      order.version += 1;
      return order;
    },
    async getOrder(id) {
      const order = perpayOrders.get(id);
      assert.ok(order);
      return order;
    },
    async listUnmatchedCredits() {
      return { items: [...unmatched.values()] };
    },
    async settleManually(payload) {
      settlements.push(payload);
      const credit = unmatched.get(payload.ledger_entry_id);
      const order = perpayOrders.get(payload.order_id);
      assert.ok(credit && order);
      order.received_amount_cents = credit.amount_cents;
      order.payment = { status: "CONFIRMED", basis: "MANUAL" };
      order.checkout.status = "CLOSED";
      order.version += 1;
      unmatched.delete(payload.ledger_entry_id);
      return { idempotent_replay: false };
    },
  };

  const f = await fixture({ demo: false, mode: "live" }, mockProvider);
  try {
    // Register two logged-in forum users + one unpaid forum order
    const forumMember = f.store.identity(
      f.store.createSession(),
      "forum:147",
      "子非漁o",
      "member",
      "aabbccddeeff00112233445566778899.png",
    );
    f.store.identity(
      f.store.createSession(),
      "forum:373",
      "黑沢花咲",
      "member",
    );
    const unpaidRow = f.store.prepare(
      forumMember,
      { amount: 10000, note: "支持月亮井", requestKey: randomUUID() },
      f.config,
    );
    const createdRaw = await mockProvider.createOrder(unpaidRow.request);
    f.store.apply({
      order_id: createdRaw.order_id,
      merchant_order_no: unpaidRow.id,
      currency: "CNY",
      requested_amount_cents: 10000,
      payable_amount_cents: 10001,
      received_amount_cents: null,
      payment_status: "UNPAID",
      payment_basis: "NONE",
      refund_status: "NONE",
      version: 1,
      checkout_status: "OPEN",
      expires_at: createdRaw.checkout.expires_at,
    });

    const creditMatchedId = randomUUID();
    const creditForumId = randomUUID();
    const creditAnonId = randomUUID();
    const creditYuebaoId = randomUUID();

    unmatched.set(creditMatchedId, {
      ledger_entry_id: creditMatchedId,
      amount_cents: 10000,
      currency: "CNY",
      state: "UNALLOCATED",
      occurred_at: new Date(unpaidRow.created + 65000).toISOString(),
      provider_order_no: "202611120001",
      merchant_order_no: null,
      memo: "商品",
      other_account: "**漁(181******50)",
      exceptions: [],
    });
    unmatched.set(creditForumId, {
      ledger_entry_id: creditForumId,
      amount_cents: 5000,
      currency: "CNY",
      state: "UNALLOCATED",
      occurred_at: new Date(Date.now() - 3 * 3600000).toISOString(),
      provider_order_no: "202611120002",
      merchant_order_no: null,
      memo: "转账",
      other_account: "**咲(138******21)",
      exceptions: [],
    });
    unmatched.set(creditAnonId, {
      ledger_entry_id: creditAnonId,
      amount_cents: 8000,
      currency: "CNY",
      state: "UNALLOCATED",
      occurred_at: new Date(Date.now() - 4 * 3600000).toISOString(),
      provider_order_no: "202611120003",
      merchant_order_no: null,
      memo: "商品",
      other_account: "**客(159******99)",
      exceptions: [],
    });
    unmatched.set(creditYuebaoId, {
      ledger_entry_id: creditYuebaoId,
      amount_cents: 95100,
      currency: "CNY",
      state: "UNALLOCATED",
      occurred_at: new Date(Date.now() - 5 * 3600000).toISOString(),
      provider_order_no: "202611120004",
      merchant_order_no: "LC20261112009988",
      memo: "转出到余额",
      other_account: "天弘基金管理有限公司",
      exceptions: [],
    });

    const guest = f.client();
    await guest.call("/api/bootstrap");
    assert.equal(
      (await guest.call("/api/admin/unmatched-credits")).status,
      403,
    );

    const admin = f.client();
    await admin.call("/api/bootstrap");
    await admin.call("/api/auth/admin", "POST", { key: f.config.adminKey });
    await admin.call("/api/bootstrap");

    const listRes = await admin.call("/api/admin/unmatched-credits");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.summary.pendingCount, 4);
    assert.equal(listRes.data.summary.autoMatchedCount, 1);

    const matchedItem = listRes.data.rows.find(
      (r) => r.ledgerEntryId === creditMatchedId,
    );
    assert.equal(matchedItem.recommendedMode, "order");
    assert.equal(matchedItem.recommendedOrderId, unpaidRow.id);
    assert.equal(matchedItem.candidates[0].donorId, "forum:147");

    const yuebaoItem = listRes.data.rows.find(
      (r) => r.ledgerEntryId === creditYuebaoId,
    );
    assert.equal(yuebaoItem.nonQrHint.flagged, true);

    // 1) Settle auto-matched forum user's unpaid order
    const s1 = await admin.call(
      `/api/admin/unmatched-credits/${creditMatchedId}/settle`,
      "POST",
      { mode: "order", orderId: unpaidRow.id, note: unpaidRow.note },
    );
    assert.equal(s1.status, 200);
    assert.equal(s1.data.settledAmount, 10000);
    assert.equal(s1.data.donorName, "子非漁o");

    // 2) Manually bind unattributed credit to logged-in forum user 黑沢花咲 (forum:373)
    const s2 = await admin.call(
      `/api/admin/unmatched-credits/${creditForumId}/settle`,
      "POST",
      { mode: "forum", donorId: "forum:373", note: "补绑论坛赞助" },
    );
    assert.equal(s2.status, 200);
    assert.equal(s2.data.settledAmount, 5000);
    assert.equal(s2.data.donorName, "黑沢花咲");

    // 3) Convert unattributed credit into independent anonymous donation
    const s3 = await admin.call(
      `/api/admin/unmatched-credits/${creditAnonId}/settle`,
      "POST",
      { mode: "anonymous", note: "无名英雄" },
    );
    assert.equal(s3.status, 200);
    assert.equal(s3.data.settledAmount, 8000);
    assert.match(s3.data.donorName, /^热心支持者——/);

    // 4) Ignore non-QR Yuebao transfer and verify pool only reflects the 3 donations (23000 cents)
    const ig = await admin.call(
      `/api/admin/unmatched-credits/${creditYuebaoId}/ignore`,
      "POST",
      { note: "余额宝赎回" },
    );
    assert.equal(ig.status, 200);
    assert.equal(ig.data.summary.pendingCount, 0);
    assert.equal(ig.data.summary.ignoredCount, 1);

    const pool = (await admin.call("/api/pool")).data;
    assert.equal(pool.balance, 23000);
    assert.equal(pool.contributions, 3);

    const ranking = (
      await admin.call("/api/ledger?kind=donation&sort=cumulative")
    ).data;
    assert.equal(ranking.total, 3);
    assert.equal(ranking.rows[0].name, "子非漁o");
    assert.equal(ranking.rows[0].amount, 10000);
    assert.ok(ranking.rows[0].avatarUrl?.endsWith(".png"));
  } finally {
    await f.close();
  }
});

test("PerPay failures use local messages and trace IDs for browser responses and reconcile logs", async (t) => {
  const { PerPayClient } = await import("../server/perpay.mjs");
  const { reconciler } = await import("../server/reconcile.mjs");
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args.join(" ")));
  const client = new PerPayClient({
    url: "https://pay.example.org",
    clientId: "test-client",
    secret: secret.toString("base64url"),
    fetchImpl: async () =>
      Response.json(
        { error: { code: "UPSTREAM_SECRET", message: "never disclose" } },
        { status: 422 },
      ),
  });
  const f = await fixture({ demo: false, mode: "live", perpay: {} }, client);
  t.after(() => f.close());
  const c = f.client();
  await c.call("/api/bootstrap");
  const res = await c.call("/api/orders", "POST", {
    amount: 500,
    note: "",
    requestKey: randomUUID(),
  });
  assert.equal(res.status, 502);
  assert.match(res.data.error, /HTTP 422.*追踪号/);
  const worker = reconciler(f.config, f.store, () => {}, client);
  try {
    await worker.tick();
  } finally {
    worker.stop();
  }
  assert.ok(logs.some((s) => s.includes("reconcile") && s.includes("422")));
  assert.doesNotMatch(
    JSON.stringify([logs, res.data]),
    /UPSTREAM_SECRET|never disclose/,
  );
});

test("fluid settings use the project revision, reject invalid input and stream to visitors", async () => {
  const f = await fixture();
  const controller = new AbortController();
  try {
    const c = f.client();
    await c.call("/api/bootstrap");
    await c.call("/api/auth/demo", "POST", { role: "admin" });
    const { project } = (await c.call("/api/bootstrap")).data;
    const stream = await fetch(f.base + "/api/events", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
    });
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    async function event() {
      while (true) {
        const end = pending.indexOf("\n\n");
        if (end < 0) {
          const { value, done } = await reader.read();
          assert.equal(done, false);
          pending += value;
          continue;
        }
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (line.startsWith("data: ")) return JSON.parse(line.slice(6));
      }
    }
    const initial = await event();
    assert.equal(initial.project.fluidEngine, "endoh");
    assert.equal(initial.project.fluidTimeScale, 100);
    const patch = (next) => c.call("/api/admin/project", "PATCH", next);
    for (const [key, invalid] of Object.entries({
      fluidEngine: ["other", false, null],
      fluidTimeScale: [14, 151, 44.5, "45"],
      fluidFineness: [600, "500", true],
      fluidViscosity: [0.19, 2.001, null, "0.5"],
      fluidSpoutHeight: [29, 151, 55.5, "80"],
    }))
      for (const v of invalid)
        assert.equal((await patch({ ...project, [key]: v })).status, 400);
    assert.equal(f.store.getMeta("project").revision, project.revision);
    const values = {
      fluidEngine: "classic",
      fluidTimeScale: 150,
      fluidFineness: 1400,
      fluidViscosity: 1.17,
      fluidSpoutHeight: 135,
    };
    const saved = await patch({ ...project, ...values });
    assert.equal(saved.status, 200);
    const next = await event();
    assert.deepEqual(next.project, saved.data.project);
    assert.equal(next.balance, initial.balance);
    for (const [k, v] of Object.entries({ ...values, fluidViscosity: 1.15 }))
      assert.equal(next.project[k], v);
    assert.equal((await patch(project)).status, 409);
    const legacy = { ...next.project, notice: "兼容旧表单" };
    for (const k of Object.keys(values)) delete legacy[k];
    const updated = await patch(legacy);
    assert.equal(updated.status, 200);
    assert.deepEqual((await event()).project, updated.data.project);
    for (const k of Object.keys(values))
      assert.equal(updated.data.project[k], next.project[k]);
    const slow = await patch({ ...updated.data.project, fluidTimeScale: 15 });
    assert.equal(slow.status, 200);
    assert.equal((await event()).project.fluidTimeScale, 15);
  } finally {
    controller.abort();
    await f.close();
  }
});
