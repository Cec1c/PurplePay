import { copyFile } from "node:fs/promises";
import { build } from "vite";

// Equivalent to VITE_STATIC_DEMO=1 VITE_BASE=/PurplePay/ vite build on Windows and POSIX.
process.env.VITE_STATIC_DEMO = "1";
process.env.VITE_BASE = "/PurplePay/";
await build();
await copyFile("dist/index.html", "dist/404.html");
