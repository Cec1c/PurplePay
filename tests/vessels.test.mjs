import test from "node:test";
import assert from "node:assert/strict";
import { chooseVessel, vessels, skins } from "../shared/vessels.ts";
test("container selects threshold inclusively, grows beyond presets and never mutates the registry", () => {
  assert.equal(chooseVessel(1000000, 0).id, "cup");
  assert.equal(chooseVessel(1000001, 0).id, "bowl");
  assert.equal(chooseVessel(5000000, 3684000).id, "bowl");
  assert.equal(chooseVessel(5000001, 3684000).id, "birdbath");
  const grown = chooseVessel(20000001, 0);
  assert.equal(grown.capacity, 40000000);
  assert.equal(grown.name, "庭院鸟浴池 · 扩容");
  assert.equal(chooseVessel(5000000, 20000001).capacity, 40000000);
  assert.equal(vessels.at(-1).capacity, 20000000);
  assert.equal(chooseVessel(0, 0).id, "cup");
  assert.equal(new Set(skins.map((s) => s.id)).size, skins.length);
});

test("personal vessel styles preserve the ledger ratio and expand capacity without changing automatic selection", () => {
  for (const id of ["cup", "cola", "coffee", "bowl", "birdbath"]) {
    const original = JSON.stringify(vessels);
    const styled = chooseVessel(5000000, 3798000, id);
    assert.equal(styled.id, id);
    const grown = chooseVessel(20000001, 0, id);
    assert.equal(grown.id, id);
    assert.equal(grown.capacity, 40000000);
    assert.equal(JSON.stringify(vessels), original);
  }
  assert.equal(chooseVessel(5000000, 3798000).id, "bowl");
  for (const retired of ["bottle", "klein", "wine", "reservoir"]) {
    assert.equal(
      vessels.some((v) => v.id === retired),
      false,
    );
    assert.equal(chooseVessel(5000000, 3798000, retired).id, "bowl");
  }
  assert.ok(skins.find((s) => s.id === "aurora")?.animated);
});
