import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.mjs";
import { createApp } from "../server/app.mjs";
import { QueryCache } from "../shared/queryCache.ts";
import {
  PERSISTENT_POOL_KEY,
  clearPersistedPoolCache,
  readPersistedPool,
  writePersistedBootstrap,
  writePersistedLedgerAndReceipts,
  writePersistedPoolUpdate,
} from "../src/persistentCache.ts";

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(k, String(v));
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

test("persistent pool cache strips csrf & viewer, ignores demo mode, and invalidates on asset change", (t) => {
  const storage = makeMemoryStorage();
  const prev = globalThis.localStorage;
  globalThis.localStorage = storage;
  t.after(() => {
    globalThis.localStorage = prev;
  });

  const baseProject = {
    title: "让冒险，继续发生。",
    name: "开源社区共建计划",
    goal: 5000000,
    skin: "orchid",
    theme: "dark",
    vessel: "auto",
    revision: 1,
  };

  // Demo mode is never persisted.
  writePersistedBootstrap(
    {
      balance: 10000,
      raised: 10000,
      withdrawn: 0,
      contributions: 1,
      updatedAt: 1000,
      project: baseProject,
      csrf: "demo-csrf",
      mode: "demo",
      paymentReady: true,
      forumReady: false,
      forumUrl: "",
      viewer: {
        name: "演示用户",
        authenticated: true,
        role: "admin",
        avatarUrl: null,
        forumAdmin: true,
      },
    },
    "/assets/index-AAA11111.js",
  );
  assert.equal(storage.getItem(PERSISTENT_POOL_KEY), null);

  // Live mode persists public pool data only, stripping csrf and viewer identity.
  writePersistedBootstrap(
    {
      balance: 250000,
      raised: 250000,
      withdrawn: 0,
      contributions: 5,
      updatedAt: 2000,
      project: baseProject,
      csrf: "live-secret-csrf",
      mode: "live",
      paymentReady: true,
      forumReady: true,
      forumUrl: "https://forum.example.com",
      viewer: {
        name: "真实管理员",
        authenticated: true,
        role: "admin",
        avatarUrl: "https://forum.example.com/avatars/abc.png",
        forumAdmin: true,
      },
    },
    "/assets/index-AAA11111.js",
  );
  writePersistedLedgerAndReceipts(
    {
      rows: [
        {
          id: "l1",
          kind: "donation",
          amount: 5000,
          name: "匿名",
          note: "",
          created: 2000,
        },
      ],
      total: 1,
    },
    [],
    "/assets/index-AAA11111.js",
  );
  writePersistedPoolUpdate(
    {
      balance: 300000,
      raised: 300000,
      withdrawn: 0,
      contributions: 6,
      updatedAt: 3000,
      project: baseProject,
    },
    "/assets/index-AAA11111.js",
  );

  const raw = storage.getItem(PERSISTENT_POOL_KEY);
  assert.ok(raw);
  assert.equal(raw.includes("live-secret-csrf"), false);
  assert.equal(raw.includes("真实管理员"), false);

  const loaded = readPersistedPool("/assets/index-AAA11111.js");
  assert.equal(loaded?.bootstrap?.balance, 300000);
  assert.equal(loaded?.bootstrap?.csrf, "");
  assert.equal(loaded?.bootstrap?.viewer.authenticated, false);
  assert.equal(loaded?.bootstrap?.viewer.role, "guest");
  assert.equal(loaded?.ledger?.rows.length, 1);

  // Asset mismatch wipes persisted cache automatically.
  assert.equal(readPersistedPool("/assets/index-BBB22222.js"), null);
  assert.equal(storage.getItem(PERSISTENT_POOL_KEY), null);
  clearPersistedPoolCache();
});

function rawGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    req.on("error", reject);
  });
}

test("QueryCache force refresh cannot be overwritten by an older slow GET", async () => {
  const cache = new QueryCache();
  let resolveOld;
  let resolveNew;
  const oldReq = cache.get("k", () => new Promise((r) => (resolveOld = r)));
  const newReq = cache.get("k", () => new Promise((r) => (resolveNew = r)), {
    force: true,
  });
  await Promise.resolve();
  resolveNew({ v: "fresh" });
  await newReq;
  assert.deepEqual(cache.peek("k"), { v: "fresh" });

  resolveOld({ v: "stale" });
  await oldReq;
  assert.deepEqual(cache.peek("k"), { v: "fresh" });
});

test("static assets return immutable/no-cache/304 while API stays no-store", async () => {
  const cwd = process.cwd();
  const tempRoot = mkdtempSync(join(tmpdir(), "purplepay-static-"));
  mkdirSync(join(tempRoot, "dist", "assets"), { recursive: true });
  mkdirSync(join(tempRoot, "dist", "music"), { recursive: true });
  writeFileSync(
    join(tempRoot, "dist", "index.html"),
    '<!doctype html><script type="module" src="/assets/index-AbCd1234.js"></script>',
  );
  writeFileSync(
    join(tempRoot, "dist", "assets", "index-AbCd1234.js"),
    'console.log("ok");',
  );
  writeFileSync(join(tempRoot, "dist", "favicon.svg"), "<svg></svg>");
  writeFileSync(join(tempRoot, "dist", "music", "track.m4a"), "m4a-data");

  process.chdir(tempRoot);
  const store = new Store(":memory:", "demo");
  const runtime = createApp(
    {
      demo: true,
      mode: "demo",
      publicUrl: "http://127.0.0.1:5197",
      secret: "test-session-secret-is-long-enough-12345",
      adminKey: "administrator-key-with-32-characters",
      trustedProxies: [],
      perpay: null,
      webhookKeys: new Map(),
      forumUrl: "",
      ssoSecret: "",
      forumAdminIds: [],
    },
    store,
  );
  const server = runtime.app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const js = await rawGet(`${base}/assets/index-AbCd1234.js`);
    assert.equal(js.status, 200);
    assert.equal(
      js.headers["cache-control"],
      "public, max-age=31536000, immutable",
    );
    assert.equal(js.headers.vary, "Accept-Encoding");
    const jsEtag = js.headers.etag;
    assert.ok(jsEtag);
    const js304 = await rawGet(`${base}/assets/index-AbCd1234.js`, {
      "if-none-match": jsEtag,
    });
    assert.equal(js304.status, 304);
    assert.equal(js304.body, "");

    const fav = await rawGet(`${base}/favicon.svg`);
    assert.equal(fav.status, 200);
    assert.equal(
      fav.headers["cache-control"],
      "public, max-age=604800, stale-while-revalidate=86400",
    );

    const html = await rawGet(`${base}/`);
    assert.equal(html.status, 200);
    assert.equal(html.headers["cache-control"], "no-cache");
    const htmlEtag = html.headers.etag;
    assert.ok(htmlEtag);
    const html304 = await rawGet(`${base}/`, {
      "if-none-match": htmlEtag,
    });
    assert.equal(html304.status, 304);
    assert.equal(html304.body, "");

    const miss = await rawGet(`${base}/assets/does-not-exist.js`);
    assert.equal(miss.status, 404);
    assert.equal(miss.headers["cache-control"], "no-store");

    for (const missingPath of [
      "/missing.css",
      "/missing.js/",
      "/missing.js/child",
      "/folder.css/nested/path",
      "/%61ssets/missing.js",
      "/assets%2fmissing.js",
      "/webhooks/perpay",
      "/webhooks/unknown",
    ]) {
      const r = await rawGet(`${base}${missingPath}`);
      assert.equal(r.status, 404, `${missingPath} should return 404`);
      assert.equal(
        r.headers["cache-control"],
        "no-store",
        `${missingPath} must return no-store`,
      );
    }

    for (const postPath of ["/assets/missing.js", "/route"]) {
      const r = await fetch(`${base}${postPath}`, { method: "POST" });
      assert.equal(r.status, 404, `POST ${postPath} should return 404`);
      assert.equal(
        r.headers.get("cache-control"),
        "no-store",
        `POST ${postPath} must return no-store`,
      );
    }

    const apiRes = await rawGet(`${base}/api/pool`);
    assert.equal(apiRes.status, 200);
    assert.equal(apiRes.headers["cache-control"], "no-store");
  } finally {
    process.chdir(cwd);
    runtime.close();
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
    store.close();
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
