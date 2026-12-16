import test from "node:test";
import assert from "node:assert/strict";
import { QueryCache } from "../shared/queryCache.ts";
import { psmChance } from "../shared/psm.ts";

test("LRU separates pages, shares pending reads, expires results and caps memory", async () => {
  let time = 0,
    calls = 0;
  const cache = new QueryCache(2, 1000, () => time);
  const load = async () => ({ count: ++calls });
  const [a, b] = await Promise.all([
    cache.get("p1", load),
    cache.get("p1", load),
  ]);
  assert.deepEqual(a, b);
  assert.equal(calls, 1);
  a.count = 900;
  assert.equal(cache.peek("p1").count, 1);
  await cache.get("p2", load);
  cache.peek("p1");
  await cache.get("p3", load);
  assert.equal(cache.peek("p2"), undefined);
  time = 16000;
  await cache.get("p1", load);
  assert.equal(calls, 4);
  await cache.get("large", async () => "a".repeat(1100));
  assert.equal(cache.peek("large"), undefined);
});
test("invalidated requests cannot refill the cache and failed requests can retry", async () => {
  const cache = new QueryCache();
  let resolve;
  const pending = cache.get("old", () => new Promise((r) => (resolve = r)));
  await Promise.resolve();
  cache.invalidate();
  resolve("stale");
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(cache.peek("old"), undefined);
  await assert.rejects(
    cache.get("fail", async () => {
      throw new Error("offline");
    }),
  );
  assert.equal(await cache.get("fail", async () => "new"), "new");
});
test("PSM probability increases from four to fifteen percent with a hard cap", () => {
  assert.equal(psmChance(4999), 0);
  assert.equal(psmChance(5000), 0.04);
  assert.ok(Math.abs(psmChance(27500) - 0.095) < 1e-10);
  assert.equal(psmChance(50000), 0.15);
  assert.equal(psmChance(500000), 0.15);
  assert.equal(psmChance(NaN), 0);
});
