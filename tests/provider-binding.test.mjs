import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { once } from "node:events";
import { Store } from "../server/store.mjs";

test(
  "startup validates credentials before first binding, preserves established origin and client",
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pp-binding-"));
    const file = join(dir, "live.sqlite");
    const entry = resolve("server/index.mjs");
    const key = Buffer.alloc(32, 33).toString("base64url");
    const env = {
      ...process.env,
      PURPLEPAY_MODE: "live",
      PURPLEPAY_PUBLIC_URL: "https://pool.example.org",
      PURPLEPAY_HOST: "127.0.0.1",
      PURPLEPAY_PORT: "0",
      PURPLEPAY_DB: file,
      PURPLEPAY_SESSION_SECRET: "a".repeat(40),
      PURPLEPAY_ADMIN_KEY: "b".repeat(40),
      MAIL_PROVIDER: "resend",
      PERPAY_URL: "https://pay.example.org",
      PERPAY_CLIENT_ID: "correct",
      PERPAY_API_SECRET: key,
      PERPAY_WEBHOOK_KEYS: JSON.stringify({ [randomUUID()]: key }),
    };
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const binding = () => {
      const db = new Store(file, "live");
      try {
        return db.getMeta("provider-binding");
      } finally {
        db.close();
      }
    };
    function fails(change, pattern) {
      const result = spawnSync(process.execPath, [entry], {
        cwd: dir,
        env: { ...env, ...change },
        encoding: "utf8",
        windowsHide: true,
        timeout: 3000,
      });
      assert.ok(result.status > 0);
      assert.match(result.stderr, pattern);
    }
    assert.ok(!binding());
    fails({ PERPAY_CLIENT_ID: "bad id" }, /PERPAY_CLIENT_ID/);
    fails(
      { PERPAY_CLIENT_ID: "mistyped", PERPAY_API_SECRET: "bad" },
      /PERPAY_API_SECRET/,
    );
    fails({ PERPAY_WEBHOOK_KEYS: "{}" }, /PERPAY_WEBHOOK_KEYS/);
    fails(
      { PERPAY_WEBHOOK_KEYS: JSON.stringify({ ["-".repeat(36)]: key }) },
      /PERPAY_WEBHOOK_KEYS/,
    );
    fails({ PERPAY_WEBHOOK_KEYS: "bad json" }, /PERPAY_WEBHOOK_KEYS/);
    assert.ok(!binding());
    const child = spawn(process.execPath, [entry], {
      cwd: dir,
      env,
      windowsHide: true,
    });
    const closed = once(child, "exit");
    try {
      const [line] = await once(child.stdout, "data", {
        signal: AbortSignal.timeout(4500),
      });
      assert.match(line.toString(), /PurplePay live/);
    } finally {
      child.kill();
      await closed;
    }
    const expected = { origin: env.PERPAY_URL, clientId: "correct" };
    assert.deepEqual(binding(), expected);
    fails({ PERPAY_CLIENT_ID: "changed" }, /bound to a different/);
    fails({ PERPAY_URL: "https://other.example.org" }, /bound to a different/);
    assert.deepEqual(binding(), expected);
  },
);
