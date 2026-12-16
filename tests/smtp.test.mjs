import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import tls from "node:tls";
import { Duplex } from "node:stream";
import { sendSmtp } from "../server/smtp.mjs";

for (const secure of [true, false]) {
  test(
    secure
      ? "SMTP uses implicit verified TLS"
      : "SMTP requires STARTTLS before authentication",
    async (t) => {
      const commands = [];
      function transport(encrypted) {
        const stream = new Duplex({
          read() {},
          write(chunk, encoding, done) {
            const command = chunk.toString().split(" ")[0].trim();
            commands.push({ command, encrypted });
            const status =
              command === "STARTTLS"
                ? 220
                : command === "AUTH"
                  ? 235
                  : command === "DATA"
                    ? 354
                    : 250;
            if (command !== "QUIT") this.push(status + " OK\r\n");
            done();
          },
        });
        queueMicrotask(() => {
          stream.authorized = true;
          stream.emit(encrypted ? "secureConnect" : "connect");
          if (encrypted === secure) stream.push("220 Hello\r\n");
        });
        return stream;
      }
      t.mock.method(net, "connect", () => transport(false));
      t.mock.method(tls, "connect", (options) => {
        assert.equal(options.rejectUnauthorized, true);
        assert.equal(options.servername, "mail.example.org");
        return transport(true);
      });
      const smtp = {
        host: "mail.example.org",
        port: secure ? 465 : 587,
        secure,
        user: "user",
        pass: "mock",
      };
      await sendSmtp(
        { smtp, from: "PurplePay <noreply@example.org>" },
        { to: "user@example.org", subject: "Verify", text: "sample" },
        AbortSignal.timeout(2000),
      );
      assert.deepEqual(
        commands.filter((c) => !c.encrypted).map((c) => c.command),
        secure ? [] : ["EHLO", "STARTTLS"],
      );
      assert.deepEqual(
        commands.filter((c) => c.encrypted).map((c) => c.command),
        ["EHLO", "AUTH", "MAIL", "RCPT", "DATA", "From:", "QUIT"],
      );
    },
  );
}

const smtpConfig = {
  from: "Mail <noreply@example.org>",
  smtp: {
    host: "mail.example.org",
    port: 465,
    secure: true,
    user: "user",
    pass: "test",
  },
};
const msg = { to: "member@example.org", subject: "hello", text: "text" };
test("SMTP rejects controls and multiple envelope addresses before opening a socket", async (t) => {
  const connect = t.mock.method(net, "connect", () => {
    throw Error("unexpected socket");
  });
  for (const bad of [
    "a@example.org,b@example.org",
    "a@example.org\r\n",
    "foo@example.org\nBcc: b@example.org",
    "x\0y@example.org",
    "<a@example.org> <b@example.org>",
  ]) {
    await assert.rejects(
      sendSmtp({ ...smtpConfig, from: bad }, msg, AbortSignal.timeout(500)),
    );
    await assert.rejects(
      sendSmtp(smtpConfig, { ...msg, to: bad }, AbortSignal.timeout(500)),
    );
  }
  assert.equal(connect.mock.callCount(), 0);
});
for (const mode of ["long", "many", "timeout", "certificate"])
  test("SMTP closes on " + mode + " and frees the mail slot", async (t) => {
    const { Accounts } = await import("../server/accounts.mjs");
    const { Store } = await import("../server/store.mjs");
    const store = new Store(":memory:", "live");
    t.after(() => store.close());
    const stub = new Duplex({
      read() {},
      write(c, e, done) {
        done();
      },
    });
    const secure = new Duplex({
      read() {},
      write(c, e, done) {
        done();
      },
    });
    secure.authorized = mode !== "certificate";
    t.mock.method(net, "connect", () => {
      queueMicrotask(() => stub.emit("connect"));
      return stub;
    });
    t.mock.method(tls, "connect", (opts) => {
      assert.ok(opts.rejectUnauthorized);
      assert.equal(opts.checkServerIdentity, tls.checkServerIdentity);
      queueMicrotask(() => {
        secure.emit("secureConnect");
        if (mode === "long") secure.push("220 " + "x".repeat(4093));
        if (mode === "many") {
          secure.push(("220-" + "x".repeat(60) + "\r\n").repeat(50));
          setImmediate(() =>
            secure.push(("220-" + "x".repeat(60) + "\r\n").repeat(14)),
          );
        }
      });
      return secure;
    });
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      mode === "timeout" ? 40 : 1500,
    );
    t.after(() => {
      clearTimeout(timer);
      stub.destroy();
    });
    const accounts = new Accounts(
      store,
      { mail: { ...smtpConfig, provider: "smtp" } },
      () => sendSmtp(smtpConfig, msg, controller.signal),
    );
    await assert.rejects(
      accounts.issue("register", msg.to, "192.0.2.49"),
      mode === "certificate"
        ? /certificate/
        : mode === "timeout"
          ? /abort|premature/i
          : /too long/,
    );
    assert.equal(secure.destroyed, true);
    assert.equal(accounts.active, 0);
  });
