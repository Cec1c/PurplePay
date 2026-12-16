import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../server/store.mjs";
import {
  Accounts,
  normalizeEmail,
  passwordHash,
  passwordMatches,
} from "../server/accounts.mjs";
import { configuration } from "../server/config.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const email = "member@example.org",
  ip = "2001:db8:1:2::1",
  password = "local sample password",
  name = "Test";
const config = {
  mail: { provider: "console", demo: true, daily: 90, monthly: 2500 },
  publicUrl: "https://app.example.org",
};
function fixture(t, overrides = {}, send = async () => {}) {
  const store = new Store(":memory:", "live");
  t.after(() => store.close());
  const accounts = new Accounts(store, { ...config, ...overrides }, send);
  return { store, accounts, db: store.db };
}
test("configuration defaults to local, closed bootstrap and HTTPS mail without credentials", () => {
  const c = configuration({ PURPLEPAY_SESSION_SECRET: "a".repeat(32) });
  assert.equal(c.authMode, "local");
  assert.equal(c.bootstrapFirstAdmin, false);
  assert.equal(c.allowRegistration, true);
  assert.equal(c.mail.provider, "resend");
  assert.equal(c.mail.daily, 90);
  assert.equal(c.mail.monthly, 2500);
  assert.equal(c.anonPrefix, "热心支持者——");
  assert.throws(() => configuration({ PURPLEPAY_AUTH_MODE: "other" }));
  assert.throws(() => configuration({ MAIL_PROVIDER: "other" }));
  assert.throws(() => configuration({ MAIL_DAILY_LIMIT: "-1" }));
});
test("scrypt salts, password policy and strict ASCII mailbox normalization", () => {
  const a = passwordHash(password);
  assert.match(a, /^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.notEqual(passwordHash(password), a);
  assert.ok(passwordMatches(password, a));
  assert.equal(passwordMatches("not-correct", a), false);
  assert.equal(passwordMatches(password, undefined), false);
  for (const v of ["1234567", "bad\0password", "a".repeat(129), null])
    assert.throws(() => passwordHash(v), { status: 400 });
  assert.equal(normalizeEmail(" A+B@EXAMPLE.ORG "), "a+b@example.org");
  for (const v of [
    "Test <x@example.org>",
    "x@example.org\r\nBcc:y@z.org",
    "中文@example.org",
    "x@localhost",
    "a..b@example.org",
    "a@-test.org",
    "a@b.c@d",
    "a".repeat(245) + "@example.org",
    null,
  ])
    assert.throws(() => normalizeEmail(v), { status: 400 });
});
for (const [dimension, seconds, count] of [
  ["ip", 60, 1],
  ["ip", 3600, 3],
  ["ip", 86400, 10],
  ["email", 60, 1],
  ["email", 3600, 3],
  ["email", 86400, 5],
  ["network", 3600, 5],
  ["network", 86400, 15],
  ["global", 3600, 30],
  ["global", 86400, 90],
  ["global", 2592000, 2500],
]) {
  test(`rolling ${dimension} cap ${count} in ${seconds}s releases exactly on boundary`, (t) => {
    const { accounts, db, store } = fixture(t);
    const now = 5000000;
    accounts.reserve("register", email, ip, now - seconds + 1);
    const seed = db.prepare("SELECT * FROM email_sends").get();
    db.exec("DELETE FROM email_sends");
    const write = db.prepare("INSERT INTO email_sends VALUES(?,?,?,?,?)");
    store.transaction(() => {
      for (let i = 0; i < count; i++)
        write.run(
          String(i),
          dimension === "email" ? seed.email_hash : "e" + i,
          dimension === "ip" ? seed.ip_hash : "i" + i,
          dimension === "network" ? seed.network_hash : "n" + i,
          now - seconds + 1,
        );
    });
    const target = dimension === "network" ? "2001:db8:1:2::ffff" : ip;
    assert.throws(() => accounts.reserve("register", email, target, now), {
      status: 429,
      retryAfter: 1,
    });
    assert.equal(
      db.prepare("SELECT count(*) n FROM email_sends").get().n,
      count,
    );
    accounts.reserve("register", email, target, now + 1);
    assert.equal(
      db.prepare("SELECT count(*) n FROM email_sends").get().n,
      seconds === 2592000 ? 1 : count + 1,
    );
  });
}
test("configured caps, IPv4 mapped aliases, IPv6 networks and overlapping windows", (t) => {
  const { accounts, db } = fixture(t, {
    mail: { ...config.mail, daily: 2, monthly: 3 },
  });
  accounts.reserve("register", email, "::ffff:192.0.2.1", 100000);
  assert.throws(
    () => accounts.reserve("register", "b@example.org", "192.0.2.1", 100001),
    { retryAfter: 59 },
  );
  accounts.reserve("register", "c@example.org", ip, 100010);
  assert.throws(
    () => accounts.reserve("register", "c@example.org", ip, 100011),
    { retryAfter: 86389 },
  );
  accounts.reserve("register", email, "2001:db8:1:3::1", 200000);
  assert.equal(
    db.prepare("SELECT count(DISTINCT network_hash) n FROM email_sends").get()
      .n,
    3,
  );
  assert.throws(() => accounts.reserve("register", email, ip, 400000), {
    retryAfter: 2292000,
  });
});
test("reservation commits before provider IO, only two active sends, failure consumes budget without activation", async (t) => {
  const calls = [];
  const { accounts, db } = fixture(
    t,
    {},
    (msg) =>
      new Promise((resolve, reject) => calls.push({ msg, resolve, reject })),
  );
  const first = accounts.issue("register", email, ip);
  const second = accounts.issue("register", "b@example.org", "192.0.2.1");
  assert.equal(db.isTransaction, false);
  assert.equal(calls.length, 2);
  await assert.rejects(
    accounts.issue("register", "c@example.org", "192.0.2.2"),
    { status: 429, retryAfter: 5 },
  );
  assert.equal(db.prepare("SELECT count(*) n FROM email_sends").get().n, 2);
  const { msg } = calls[0];
  const pending = db
    .prepare("SELECT * FROM email_challenges WHERE id=?")
    .get(msg.challengeId);
  assert.equal(pending.sent, 0);
  assert.match(pending.code_hash, /^[a-f0-9]{64}$/);
  assert.ok(pending.expires_at - Math.floor(Date.now() / 1000) >= 599);
  for (const table of ["email_sends", "email_challenges"]) {
    const values = Object.values(
      db.prepare("SELECT * FROM " + table + " WHERE id=?").get(msg.challengeId),
    );
    for (const plain of [ip, email, msg.code])
      assert.ok(!values.includes(plain));
  }
  assert.throws(
    () => accounts.consume("register", { ...msg, email, name, password }, ip),
    { status: 400 },
  );
  calls[0].resolve();
  calls[1].reject(new Error("unavailable"));
  const [result] = await Promise.all([first, assert.rejects(second)]);
  assert.equal(result.expiresIn, 600);
  assert.equal(result.retryAfter, 60);
  assert.match(result.challengeId, /^[0-9a-f]{64}$/);
  assert.equal(
    db.prepare("SELECT sum(sent) n FROM email_challenges").get().n,
    1,
  );
  assert.equal(accounts.active, 0);
  await assert.rejects(
    accounts.issue("register", "b@example.org", "192.0.2.1"),
    { status: 429 },
  );
});
test("wrong attempts commit, challenges bind purpose, address, email and expiry, resend invalidates and consumption is atomic", (t) => {
  const { accounts, store, db } = fixture(t, { bootstrapFirstAdmin: true });
  const session = store.createSession();
  const make = () => {
    const { id, code } = accounts.reserve("register", email, ip);
    db.exec(
      "UPDATE email_challenges SET sent=1; UPDATE email_sends SET created_at=created_at-61",
    );
    return { email, name, password, challengeId: id, code };
  };
  const submit = (input, source = ip) =>
    accounts.consume("register", input, source, session);
  const first = make();
  assert.throws(() => submit(first, "2001:db8:1:2::2"), { status: 400 });
  assert.throws(() => submit({ ...first, email: "b@example.org" }), {
    status: 400,
  });
  assert.throws(() => accounts.consume("reset_password", first, ip, session), {
    status: 400,
  });
  for (let i = 1; i <= 5; i++) {
    assert.throws(
      () =>
        submit({
          ...first,
          code: first.code === "000000" ? "111111" : "000000",
        }),
      { status: 400 },
    );
    assert.equal(
      db.prepare("SELECT attempts FROM email_challenges").get().attempts,
      i,
    );
  }
  assert.throws(() => submit(first), { status: 400 });
  const second = make();
  assert.equal(
    db.prepare("SELECT count(*) n FROM email_challenges").get().n,
    1,
  );
  assert.throws(() => submit(first), { status: 400 });
  db.exec("UPDATE email_challenges SET expires_at=0");
  assert.throws(() => submit(second), { status: 400 });
  const third = make();
  db.exec(
    "CREATE TRIGGER fail_user BEFORE INSERT ON local_users BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  assert.throws(() => submit(third), /rollback/);
  assert.equal(
    db.prepare("SELECT count(*) n FROM email_challenges").get().n,
    1,
  );
  db.exec("DROP TRIGGER fail_user");
  const result = submit(third, "2001:0db8:1:2:0:0:0:1");
  assert.equal(result.role, "admin");
  assert.equal(store.session(session.id), undefined);
  assert.equal(
    db.prepare("SELECT count(*) n FROM email_challenges").get().n,
    0,
  );
  assert.throws(() => submit(third), { status: 400 });
  assert.throws(() => accounts.reserve("register", email, ip), { status: 409 });
  const next = accounts.reserve("register", "b@example.org", "192.0.2.5");
  db.exec("UPDATE email_challenges SET sent=1");
  assert.equal(
    submit(
      {
        ...third,
        email: "b@example.org",
        challengeId: next.id,
        code: next.code,
      },
      "192.0.2.5",
    ).role,
    "member",
  );
});
test("CLI promotion, downgrade and re-enable survive restart and protect configured admins", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "purplepay-cli-"));
  let reopened;
  t.after(() => {
    reopened?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const database = join(dir, "users.sqlite");
  const store = new Store(database);
  const accounts = new Accounts(store, config);
  const challenge = accounts.reserve("register", email, ip);
  store.db.exec("UPDATE email_challenges SET sent=1");
  const session = accounts.consume(
    "register",
    { name, email, password, code: challenge.code, challengeId: challenge.id },
    ip,
    store.createSession(),
  );
  store.db.exec("UPDATE local_users SET disabled=1");
  store.close();
  const run = (args, admin = "") =>
    spawnSync(process.execPath, ["scripts/promote-admin.mjs", email, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        PURPLEPAY_MODE: "demo",
        PURPLEPAY_DB: database,
        PURPLEPAY_SESSION_SECRET: "a".repeat(32),
        PURPLEPAY_ADMIN_EMAILS: admin,
      },
    });
  assert.equal(run([]).status, 0);
  assert.equal(run(["--enable"]).status, 0);
  assert.equal(run(["--demote"], email).status, 1);
  reopened = new Store(database);
  assert.equal(reopened.session(session.id).role, "admin");
  assert.equal(
    reopened.db.prepare("SELECT disabled FROM local_users").get().disabled,
    0,
  );
  assert.equal(run(["--demote"]).status, 0);
  assert.equal(reopened.session(session.id).role, "member");
  assert.throws(
    () =>
      new Accounts(reopened, config).reserve("register", "c@example.org", ip),
    { status: 429 },
  );
});

test("new challenges supersede the same purpose across networks without replacing another purpose", (t) => {
  const { accounts, db } = fixture(t);
  const first = accounts.reserve("register", email, ip, 10000);
  const second = accounts.reserve("register", email, "192.0.2.10", 10061);
  accounts.reserve("reset_password", email, "192.0.2.11", 10122);
  const has = db.prepare("SELECT 1 FROM email_challenges WHERE id=?");
  assert.equal(has.get(first.id), undefined);
  assert.ok(has.get(second.id));
  assert.equal(
    db.prepare("SELECT COUNT(*) n FROM email_challenges").get().n,
    2,
  );
});
test("reset acceptance is independent of a pending or failed delivery, and never activates a failed code", async (t) => {
  const { accounts, db, store } = fixture(t);
  const { id, code } = accounts.reserve("register", email, ip);
  db.exec(
    "UPDATE email_challenges SET sent=1; UPDATE email_sends SET created_at=created_at-61",
  );
  accounts.consume(
    "register",
    { email, name, password, challengeId: id, code },
    ip,
    store.createSession(),
  );
  let fail;
  const pending = new Promise((_, reject) => {
    fail = reject;
  });
  let calls = 0;
  accounts.send = () => {
    calls++;
    return pending;
  };
  const [known, missing] = await Promise.all([
    accounts.issue("reset_password", email, ip),
    accounts.issue("reset_password", "absent@example.org", "192.0.2.41"),
  ]);
  assert.equal(calls, 0);
  assert.deepEqual(
    { ...known, challengeId: "" },
    { ...missing, challengeId: "" },
  );
  await new Promise(setImmediate);
  assert.equal(calls, 1);
  fail(new Error("offline"));
  await new Promise(setImmediate);
  assert.equal(accounts.active, 0);
  assert.equal(
    db.prepare("SELECT sum(sent) n FROM email_challenges").get().n,
    0,
  );
});
test("legacy nickname grants are retired for manual review and cannot be claimed by a new login", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pp-uid-"));
  const file = join(dir, "store.sqlite");
  const db = new Store(file, "live");
  db.db.exec(
    "INSERT INTO donor_profiles(id,name,role) VALUES ('pending:alice','Alice','admin')",
  );
  db.close();
  const reopened = new Store(file, "live");
  t.after(() => {
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(reopened.members().length, 0);
  assert.ok(
    reopened.db
      .prepare("SELECT 1 FROM audit WHERE action='admin.pending.review'")
      .get(),
  );
  assert.equal(
    reopened.identity(reopened.createSession(), "forum:17", "Alice", "member")
      .role,
    "member",
  );
});
