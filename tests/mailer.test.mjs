import test from "node:test";
import assert from "node:assert/strict";
import { sendVerificationMail, mailReady } from "../server/mailer.mjs";
import { configuration } from "../server/config.mjs";

const request = {
  to: "someone@example.org",
  code: "001234",
  challengeId: "a".repeat(64),
  purpose: "register",
  publicUrl: "https://app.example.org",
};
const mail = {
  provider: "resend",
  key: "test-only",
  from: "PurplePay <noreply@mail.example.org>",
};
for (const provider of ["resend", "webhook"])
  test(
    provider +
      " sends HTTPS text, idempotency, bounded reads and twelve second timeout",
    async (t) => {
      const cfg = {
        ...mail,
        provider,
        url: "https://relay.example.org/send",
        token: "relay-secret",
      };
      const signal = new AbortController().signal;
      t.mock.method(AbortSignal, "timeout", (ms) => {
        assert.equal(ms, 12000);
        return signal;
      });
      let remaining = 5000,
        cancelled = false;
      const fetch = t.mock.method(
        globalThis,
        "fetch",
        async () =>
          new Response(
            new ReadableStream({
              type: "bytes",
              pull(controller) {
                const view = controller.byobRequest.view;
                const n = Math.min(view.byteLength, 512);
                remaining -= n;
                controller.byobRequest.respond(n);
              },
              cancel() {
                cancelled = true;
              },
            }),
          ),
      );
      await sendVerificationMail(request, cfg);
      assert.equal(fetch.mock.callCount(), 1);
      const [url, init] = fetch.mock.calls[0].arguments;
      assert.equal(
        url,
        provider === "resend" ? "https://api.resend.com/emails" : cfg.url,
      );
      assert.equal(init.signal, signal);
      assert.equal(init.redirect, "error");
      assert.equal(init.method, "POST");
      assert.equal(
        init.headers.Authorization,
        "Bearer " + (provider === "resend" ? mail.key : cfg.token),
      );
      assert.equal(
        init.headers["Idempotency-Key"],
        "register-" + request.challengeId,
      );
      assert.equal(init.headers["Content-Type"], "application/json");
      const body = JSON.parse(init.body);
      assert.match(body.subject, /注册/);
      for (const text of [
        "001234",
        "10 分钟",
        "网络",
        "请勿",
        request.publicUrl,
      ])
        assert.ok(body.text.includes(text));
      if (provider === "resend") {
        assert.deepEqual(body.to, [request.to]);
        assert.equal(body.from, cfg.from);
        assert.equal(body.html, undefined);
      } else
        assert.deepEqual(body, {
          ...request,
          expiresIn: 600,
          subject: body.subject,
          text: body.text,
        });
      assert.equal(remaining, 904);
      assert.equal(cancelled, true);
    },
  );
test("timeouts and non-2xx failures expose neither provider body, user mailbox, code nor key", async (t) => {
  const sensitive = [
    mail.key,
    request.code,
    request.to,
    "private response",
  ].join(" ");
  const logs = [];
  for (const level of ["error", "log", "warn"])
    t.mock.method(console, level, (...args) => logs.push(args.join(" ")));
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(sensitive, { status: 422 }),
  );
  await assert.rejects(sendVerificationMail(request, mail), {
    status: 502,
    message: "验证码发送失败，请稍后重试",
  });
  globalThis.fetch.mock.mockImplementation(async () => {
    throw new DOMException(sensitive, "TimeoutError");
  });
  await assert.rejects(sendVerificationMail(request, mail), {
    status: 502,
    message: "验证码发送失败，请稍后重试",
  });
  assert.deepEqual(logs, [
    "mail provider status 422",
    "mail provider unavailable",
  ]);
});
test("missing configuration and insecure relay never make an outbound request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw Error();
  });
  for (const config of [
    { ...mail, key: "" },
    { ...mail, from: "" },
    { provider: "webhook", url: "http://example.org", token: "example" },
    { provider: "webhook", url: "https://example.org", token: "" },
  ]) {
    assert.equal(mailReady(config), false);
    await assert.rejects(sendVerificationMail(request, config), {
      status: 503,
    });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("live rejects console before startup, only explicit demo transport may print a code", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const env = {
    PURPLEPAY_SESSION_SECRET: "b".repeat(40),
    MAIL_PROVIDER: "console",
  };
  assert.throws(
    () => configuration({ ...env, PURPLEPAY_MODE: "live" }),
    /resend.*webhook.*smtp/,
  );
  await assert.rejects(
    sendVerificationMail(request, { provider: "console", demo: false }),
    { status: 503 },
  );
  assert.equal(log.mock.callCount(), 0);
  await sendVerificationMail(request, configuration(env).mail);
  assert.equal(
    log.mock.calls[0].arguments[0],
    "[PurplePay Mail/Console] purpose=register challenge=aaaaaaaa code=001234",
  );
});
test("live registration and recovery logs contain only provider status for rejection and timeout", async (t) => {
  const logs = [];
  for (const key of ["warn", "log", "error"])
    t.mock.method(console, key, (...v) => logs.push(v.join(" ")));
  const cfg = configuration({
    PURPLEPAY_MODE: "live",
    PURPLEPAY_PUBLIC_URL: request.publicUrl,
    PURPLEPAY_SESSION_SECRET: "b".repeat(40),
    PURPLEPAY_ADMIN_KEY: "c".repeat(40),
    RESEND_API_KEY: mail.key,
    MAIL_FROM: mail.from,
  });
  const privateText = [request.to, request.code, mail.key, "private body"].join(
    " ",
  );
  let outcome = 200;
  t.mock.method(globalThis, "fetch", async () => {
    if (!outcome) throw new DOMException(privateText, "TimeoutError");
    return new Response(privateText, { status: outcome });
  });
  for (const purpose of ["register", "reset_password"]) {
    for (outcome of [200, 403, 0]) {
      const result = sendVerificationMail({ ...request, purpose }, cfg.mail);
      if (outcome === 200) await result;
      else await assert.rejects(result, { status: 502 });
    }
  }
  assert.deepEqual(
    logs,
    Array(2)
      .fill(["mail provider status 403", "mail provider unavailable"])
      .flat(),
  );
});
