import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { licenseText, verifyLicenses } from "../scripts/licenses.ts";
import { resolve } from "node:path";

test("frontend licenses include actual transitive code, font, QR and PerPay in full", () => {
  const id = resolve("node_modules/trough/index.js").replaceAll("\\", "/");
  const text = licenseText([id, id]);
  assert.equal(verifyLicenses(text), 10);
  assert.match(text, /## trough@/);
  assert.match(text, /SIL OPEN FONT LICENSE Version 1.1/);
  assert.match(text, /## qrcode@/);
  assert.match(text, /## PerPay/);
  assert.throws(() => verifyLicenses(text.slice(0, -15)));
  assert.throws(() => verifyLicenses(text.replace("## react@", "## missing@")));
});
test("both workflows gate the same revision before installation and before artifact upload", () => {
  for (const name of ["check", "deploy-pages"]) {
    const workflow = readFileSync(
      ".github/workflows/" + name + ".yml",
      "utf8",
    ).replaceAll("\r", "");
    assert.match(workflow, /fetch-depth: 0\s+persist-credentials: false/);
    for (const [, pin] of workflow.matchAll(/uses: actions\/[\w-]+@(\S+)/g))
      assert.match(pin, /^[0-9a-f]{40}$/);
    const steps = [...workflow.matchAll(/- run: (.+)/g)].map((m) => m[1]);
    assert.deepEqual(steps, [
      "npm run check:sanitize",
      "npm ci --ignore-scripts",
      "npm run format:check",
      "npm run check",
      "npm test",
      "npm run build",
      "npm run check:licenses",
      "npm run check:sanitize -- --dist",
      "npm run build:pages",
      `grep -Fq 'src="/PurplePay/assets/' dist/index.html`,
      "cmp dist/index.html dist/404.html",
      "npm run check:licenses",
      "npm run check:sanitize -- --dist",
    ]);
    assert.doesNotMatch(workflow, /continue-on-error|always\(\)/);
    if (name === "deploy-pages") {
      assert.ok(
        workflow.indexOf("actions/upload-pages-artifact") >
          workflow.lastIndexOf("npm run check:sanitize -- --dist"),
      );
      assert.match(workflow, /deploy:\s+needs: build\s+if: success\(\)/);
    }
  }
});
