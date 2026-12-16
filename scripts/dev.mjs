import { spawn } from "node:child_process";
const children = [
  spawn(process.execPath, ["--env-file-if-exists=.env", "server/index.mjs"], {
    stdio: "inherit",
    env: {
      ...process.env,
      PURPLEPAY_MODE: process.env.PURPLEPAY_MODE || "demo",
    },
  }),
  spawn(process.execPath, ["node_modules/vite/bin/vite.js"], {
    stdio: "inherit",
  }),
];
for (const child of children)
  child.on("exit", (code) => {
    for (const sibling of children) if (sibling !== child) sibling.kill();
    process.exitCode = code || 0;
  });
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => children.forEach((child) => child.kill()));
