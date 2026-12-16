import { spawn } from "node:child_process";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const port = Number(process.env.PREVIEW_PORT || 5188);
try {
  const existing = await fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(1000),
  });
  if (existing.ok) {
    console.log(`Preview is already running at http://127.0.0.1:${port}`);
    process.exit(0);
  }
} catch {}
mkdirSync(".local", { recursive: true });
const out = openSync(".local/preview.log", "a"),
  err = openSync(".local/preview-error.log", "a");
const child = spawn(
  process.execPath,
  ["--env-file-if-exists=.env", resolve("server/index.mjs")],
  {
    cwd: resolve("."),
    env: {
      ...process.env,
      PURPLEPAY_MODE: "demo",
      PURPLEPAY_HOST: "127.0.0.1",
      PURPLEPAY_PORT: String(port),
      PURPLEPAY_PUBLIC_URL: `http://127.0.0.1:${port}`,
    },
    detached: true,
    windowsHide: true,
    stdio: ["ignore", out, err],
  },
);
writeFileSync(".local/preview.pid", String(child.pid));
child.unref();
let ready = false;
for (let i = 0; i < 30; i++) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(500),
    });
    if (response.ok) {
      ready = true;
      break;
    }
  } catch {}
}
if (!ready)
  throw new Error("Preview did not start; inspect .local/preview-error.log");
console.log(`Preview ready at http://127.0.0.1:${port}`);
