import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { decodeKey, perpayOrigin, validateClientId, UUID } from "./perpay.mjs";
import ipaddr from "ipaddr.js";

function choice(value, allowed, key) {
  if (!allowed.includes(value)) throw new Error("Invalid " + key);
  return value;
}
function positive(value, fallback) {
  const n = Number(value || fallback);
  if (!Number.isSafeInteger(n) || n < 1)
    throw new Error("Expected positive integer");
  return n;
}
function flag(value, fallback = false) {
  return (
    choice(value || String(fallback), ["true", "false"], "boolean") === "true"
  );
}
export function configuration(env = process.env) {
  const mode = env.PURPLEPAY_MODE || "demo";
  if (!["demo", "live"].includes(mode))
    throw new Error("PURPLEPAY_MODE must be demo or live");
  const demo = mode === "demo";
  const authMode = choice(
    env.PURPLEPAY_AUTH_MODE || "local",
    ["local", "forum", "both"],
    "PURPLEPAY_AUTH_MODE",
  );
  const provider = choice(
    env.MAIL_PROVIDER || "resend",
    ["resend", "webhook", "console", "smtp"],
    "MAIL_PROVIDER",
  );
  const secure = flag(env.SMTP_SECURE, true);
  const mail = {
    provider,
    demo,
    from: env.MAIL_FROM?.trim() || "",
    key: env.RESEND_API_KEY?.trim() || "",
    url: env.MAIL_WEBHOOK_URL || "",
    token: env.MAIL_WEBHOOK_TOKEN?.trim() || "",
    smtp: {
      host: env.SMTP_HOST,
      port: positive(env.SMTP_PORT, secure ? 465 : 587),
      secure,
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
    daily: positive(env.MAIL_DAILY_LIMIT, 90),
    monthly: positive(env.MAIL_MONTHLY_LIMIT, 2500),
  };
  if (provider === "console" && !demo)
    throw new Error(
      "MAIL_PROVIDER=console 仅限本机 demo，live 请使用 resend、webhook 或 smtp。",
    );
  const host = env.PURPLEPAY_HOST || "127.0.0.1";
  if (demo && !["127.0.0.1", "::1", "localhost"].includes(host))
    throw new Error("Demo must bind to loopback");
  const publicUrl = new URL(env.PURPLEPAY_PUBLIC_URL || "http://127.0.0.1:5188")
    .origin;
  if (!demo && !publicUrl.startsWith("https://"))
    throw new Error("Live mode requires HTTPS public URL");
  mkdirSync(".local", { recursive: true });
  let secret = env.PURPLEPAY_SESSION_SECRET;
  if (!secret && demo) {
    const file = resolve(".local/demo-session-secret");
    if (!existsSync(file))
      writeFileSync(file, randomBytes(48).toString("base64url"), {
        mode: 0o600,
      });
    secret = readFileSync(file, "utf8").trim();
  }
  if (!secret || secret.length < 32)
    throw new Error("A session secret of at least 32 characters is required");
  if (
    !demo &&
    (!env.PURPLEPAY_ADMIN_KEY || env.PURPLEPAY_ADMIN_KEY.length < 32)
  )
    throw new Error("Live mode requires a strong administrator key");
  const keys = new Map();
  let webhookKeys;
  try {
    webhookKeys = JSON.parse(env.PERPAY_WEBHOOK_KEYS || "{}");
  } catch {
    throw new Error("PERPAY_WEBHOOK_KEYS 必须是 JSON 对象。");
  }
  if (
    !webhookKeys ||
    typeof webhookKeys !== "object" ||
    Array.isArray(webhookKeys)
  )
    throw new Error("PERPAY_WEBHOOK_KEYS 必须是 JSON 对象。");
  for (const [id, key] of Object.entries(webhookKeys)) {
    if (!UUID.test(id)) throw new Error("Invalid PERPAY_WEBHOOK_KEYS key ID");
    keys.set(id, decodeKey(key, "PERPAY_WEBHOOK_KEYS"));
  }
  if (!demo && env.PERPAY_URL) {
    validateClientId(env.PERPAY_CLIENT_ID);
    decodeKey(env.PERPAY_API_SECRET, "PERPAY_API_SECRET");
    if (!keys.size) throw new Error("请配置 PERPAY_WEBHOOK_KEYS。");
  }
  if (env.PURPLEPAY_SSO_SECRET && env.PURPLEPAY_SSO_SECRET.length < 32)
    throw new Error("SSO secret must have at least 32 characters");
  if (
    env.PURPLEPAY_FORUM_URL &&
    !/^https:\/\/[^/]+\/?$/.test(env.PURPLEPAY_FORUM_URL)
  )
    throw new Error("Forum URL must be an HTTPS origin");
  const trustedProxies = (env.PURPLEPAY_TRUSTED_PROXIES || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  for (const cidr of trustedProxies) {
    try {
      const [ip, prefix] = cidr.includes("/")
        ? ipaddr.parseCIDR(cidr)
        : [ipaddr.parse(cidr), 128];
      if (prefix === 0 || !ip) throw new Error();
    } catch {
      throw new Error("Trusted proxies must be explicit IPs or nonzero CIDRs");
    }
  }
  return {
    mode,
    demo,
    authMode,
    mail,
    adminEmails: (env.PURPLEPAY_ADMIN_EMAILS || "")
      .split(",")
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
    bootstrapFirstAdmin: flag(env.PURPLEPAY_BOOTSTRAP_FIRST_ADMIN),
    allowRegistration: flag(env.PURPLEPAY_ALLOW_REGISTRATION, true),
    anonPrefix: env.PURPLEPAY_ANON_PREFIX?.trim() || "热心支持者——",
    host,
    publicUrl,
    port: Number(env.PURPLEPAY_PORT || 5189),
    secret,
    database: resolve(env.PURPLEPAY_DB || `.local/${mode}.sqlite`),
    adminKey: env.PURPLEPAY_ADMIN_KEY || "",
    trustedProxies,
    perpay: env.PERPAY_URL
      ? {
          url: perpayOrigin(env.PERPAY_URL),
          clientId: env.PERPAY_CLIENT_ID,
          secret: env.PERPAY_API_SECRET,
        }
      : null,
    webhookKeys: keys,
    forumUrl: env.PURPLEPAY_FORUM_URL || "",
    ssoSecret: env.PURPLEPAY_SSO_SECRET || "",
    forumAdminIds: (env.PURPLEPAY_FORUM_ADMIN_IDS || "")
      .split(",")
      .filter(Boolean),
  };
}
