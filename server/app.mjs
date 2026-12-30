import { validateFluidSettingsPatch } from "../shared/fluidSettings.ts";
import { matchesMember } from "../shared/memberSearch.ts";
import { validateAvatar } from "./avatar.mjs";
import { Accounts, avatarUrl } from "./accounts.mjs";
import { mailReady } from "./mailer.mjs";
import express from "express";
import multer from "multer";
import QRCode from "qrcode";
import ipaddr from "ipaddr.js";
import {
  createHmac,
  createHash,
  timingSafeEqual,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { resolve, relative } from "node:path";
import { existsSync } from "node:fs";
import {
  PerPayClient,
  checkoutData,
  providerFailure,
  ProviderError,
  UUID,
  orderSnapshot,
  verifyWebhook,
} from "./perpay.mjs";
import { AppError } from "./store.mjs";
import { buildSuspectedCreditsView } from "./suspected.mjs";
import { skins, vessels } from "../shared/vessels.ts";
import { dashboard } from "./dashboard.mjs";
import { psmChance } from "../shared/psm.ts";
import { paymentNoticeDefaults } from "../shared/paymentNotice.ts";

const equal = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
const uuid = (value) =>
  typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);
function amount(value, max = 500000) {
  if (!Number.isSafeInteger(value) || value < 100 || value > max)
    throw new AppError(400, `请输入 1–${max / 100} 元的金额，最多两位小数。`);
  return value;
}
function text(value, max, min = 0) {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.length > max
  )
    throw new AppError(400, `文字长度应为 ${min}–${max} 个字符。`);
  return value.trim();
}

export function createApp(config, store, options = {}) {
  const app = express(),
    streams = new Set(),
    inFlight = new Map();
  const accounts = new Accounts(store, config, options.sendMail);
  const authMode = config.authMode ?? "local";
  const forumReady =
    authMode !== "local" && Boolean(config.forumUrl && config.ssoSecret);
  const localEnabled = authMode !== "forum";
  if (config.anonPrefix) store.anonPrefix = config.anonPrefix;
  const provider =
    options.provider ||
    (config.perpay && !config.demo ? new PerPayClient(config.perpay) : null);
  app.disable("x-powered-by");
  if (config.trustedProxies.length)
    app.set("trust proxy", config.trustedProxies);
  const fingerprint = (req, groupNetwork = true) => {
    let value = req.ip || req.socket.remoteAddress || "unknown";
    try {
      let ip = ipaddr.parse(value);
      if (ip.kind() === "ipv6" && ip.isIPv4MappedAddress())
        ip = ip.toIPv4Address();
      value =
        groupNetwork && ip.kind() === "ipv6"
          ? ip.parts
              .slice(0, 4)
              .map((part) => part.toString(16))
              .join(":") + "::/64"
          : ip.toString();
    } catch {}
    return createHmac("sha256", config.secret).update(value).digest("hex");
  };
  const broadcast = () => {
    const payload = `data: ${JSON.stringify(store.summary())}\n\n`;
    for (const stream of streams) stream.write(payload);
  };
  const secure = config.publicUrl.startsWith("https://");
  const cookieName = secure ? "__Host-purplepay" : "purplepay";
  const setCookie = (res, session) =>
    res.cookie(cookieName, session.id, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: 7 * 86400000,
    });
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
    if (!config.demo)
      res.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
      );
    if (
      config.demo &&
      !["127.0.0.1", "localhost", "::1", "[::1]"].includes(req.hostname)
    ) {
      return res.status(403).json({ error: "本地演示只允许本机访问" });
    }
    next();
  });
  app.get("/api/avatars/:id", (req, res) => {
    if (!/^[a-f0-9]{32}$/.test(req.params.id)) return res.sendStatus(404);
    const row = store.db
      .prepare("SELECT * FROM user_avatars WHERE id=?")
      .get(req.params.id);
    // Old records may contain unconsumed data. Serve only regenerated pixels
    // and bind conditional requests to those bytes, never the original ETag.
    const bytes = row && validateAvatar(Buffer.from(row.file), row.mime);
    if (!bytes) return res.sendStatus(404);
    const etag = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
    res.set({
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      ETag: '"' + etag + '"',
      "Cache-Control": "public, max-age=604800, immutable",
    });
    const tags =
      req
        .get("If-None-Match")
        ?.split(",")
        .map((tag) => tag.trim().replace(/^W\//, "")) ?? [];
    if (tags.includes("*") || tags.includes(res.get("ETag")))
      return res.status(304).end();
    res.send(bytes);
  });
  app.get("/api/health", (req, res) =>
    res.json({ ok: true, mode: config.mode, version: "0.1.0" }),
  );
  app.post(
    "/webhooks/perpay",
    express.raw({ type: "application/json", limit: "64kb" }),
    (req, res) => {
      if (config.demo || !provider || !config.webhookKeys.size)
        throw new AppError(503, "支付通知尚未启用");
      if (!Buffer.isBuffer(req.body))
        throw new AppError(400, "通知必须为 JSON");
      const verified = verifyWebhook(
        new Headers(req.headers),
        req.body,
        config.webhookKeys,
      );
      if (
        store.apply(verified.snapshot, {
          id: verified.event.event_id,
          digest: verified.digest,
        })
      )
        broadcast();
      res.json({
        schema: "perpay:webhook-ack:v1",
        ack: true,
        event_id: verified.event.event_id,
        delivery_id: verified.deliveryId,
      });
    },
  );
  app.use("/webhooks", (_req, res) =>
    res.status(404).json({ error: "接口不存在" }),
  );
  // 20,000 CJK characters need up to 60 KB before JSON framing.
  app.use("/api/admin/project", express.json({ limit: "128kb" }));
  app.use("/api", express.json({ limit: "24kb" }));
  app.use("/api", (req, res, next) => {
    const cookie = (req.headers.cookie || "")
      .split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);
    let session = cookie && store.session(cookie);
    if (session?.user_id?.startsWith("local:")) {
      const user = accounts.byId(session.user_id);
      if (!localEnabled || !user || user.disabled) session = null;
      else session.role = accounts.role(user);
    } else if (session?.user_id?.startsWith("forum:") && !forumReady)
      session = null;
    if (!session) {
      store.rate(`session:${fingerprint(req)}`, 120, 3600000);
      session = store.createSession();
      setCookie(res, session);
    }
    req.viewer = session;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (
        req.headers.origin !== config.publicUrl ||
        !equal(req.headers["x-csrf-token"], session.csrf)
      )
        throw new AppError(403, "会话校验失败，请刷新页面后重试。");
    }
    next();
  });
  const authenticated = (req, _res, next) => {
    if (!req.viewer.user_id)
      throw new AppError(401, "登录账号后可查看完整凭证。");
    next();
  };
  const admin = (req, _res, next) => {
    if (req.viewer.role !== "admin")
      throw new AppError(403, "此操作需要项目管理员权限。");
    next();
  };
  const owner = (req) => {
    const row = store.order(req.params.id);
    if (
      !row ||
      !(
        row.session_id === req.viewer.id ||
        (row.user_id && row.user_id === req.viewer.user_id)
      )
    )
      throw new AppError(404, "未找到这笔订单。");
    return row;
  };
  const viewOrder = (row) => {
    const snapshot = row.snapshot;
    const expiration = snapshot?.expires_at
      ? new Date(snapshot.expires_at).getTime()
      : row.created + 600000;
    const status =
      snapshot?.payment_status === "DISPUTED" ||
      (snapshot && snapshot.refund_status !== "NONE")
        ? "review"
        : row.credited > 0
          ? "confirmed"
          : expiration < Date.now() ||
              ["EXPIRED", "CLOSED"].includes(snapshot?.checkout_status)
            ? "expired"
            : snapshot
              ? "pending"
              : "creating";
    return {
      id: row.id,
      name: row.name,
      amount: row.amount,
      payable: snapshot?.payable_amount_cents || row.amount,
      received: row.credited,
      note: row.note,
      status,
      // Stable per-order lottery, available only after verified credit. Repeated
      // polling cannot reroll it and frontend randomness cannot confirm payment.
      psmInvite:
        status === "confirmed" &&
        Boolean(store.getMeta("project").flightEnabled) &&
        createHmac("sha256", config.secret)
          .update(`psm:${row.id}`)
          .digest()
          .readUInt32BE(0) /
          2 ** 32 <
          psmChance(row.amount),
      created: row.created,
      expires: expiration,
      qrUrl:
        snapshot && status === "pending" ? `/api/orders/${row.id}/qr` : null,
      checkoutUrl: snapshot?.checkout_url || null,
    };
  };
  async function syncOrder(row, create = false) {
    if (config.demo) {
      if (!row.snapshot)
        store.apply({
          order_id: randomUUID(),
          merchant_order_no: row.id,
          currency: "CNY",
          requested_amount_cents: row.amount,
          payable_amount_cents: row.amount,
          received_amount_cents: null,
          payment_status: "UNPAID",
          refund_status: "NONE",
          version: 1,
          checkout_status: "OPEN",
          expires_at: new Date(row.created + 600000).toISOString(),
        });
      return store.order(row.id);
    }
    if (!provider) throw new AppError(503, "收款服务正在准备中，请稍后再来。");
    if (inFlight.has(row.id)) return inFlight.get(row.id);
    const promise = (async () => {
      const raw =
        create || !row.provider_id
          ? await provider.createOrder(row.request)
          : await provider.getOrder(row.provider_id);
      if (store.apply(orderSnapshot(raw, provider.origin))) broadcast();
      return store.order(row.id);
    })();
    inFlight.set(row.id, promise);
    try {
      return await promise;
    } finally {
      inFlight.delete(row.id);
    }
  }
  app.get("/api/bootstrap", (req, res) =>
    res.json({
      ...store.summary(),
      csrf: req.viewer.csrf,
      mode: config.mode,
      paymentReady: config.demo || Boolean(provider && config.webhookKeys.size),
      authMode,
      forumReady,
      forumUrl: forumReady ? config.forumUrl : "",
      mailReady: localEnabled && mailReady(config.mail),
      allowRegistration: localEnabled && config.allowRegistration !== false,
      viewer: {
        name: req.viewer.name,
        authenticated: Boolean(req.viewer.user_id),
        role: req.viewer.role,
        avatarUrl: avatarUrl(req.viewer.avatar, config),
        authType: req.viewer.user_id?.startsWith("local:")
          ? "local"
          : req.viewer.user_id?.startsWith("forum:")
            ? "forum"
            : null,
        forumAdmin: req.viewer.forum_admin === 1,
      },
    }),
  );
  app.get("/api/pool", (req, res) => res.json(store.summary()));
  app.get("/api/ledger", (req, res) => {
    const kind = ["donation", "withdrawal", "adjustment"].includes(
      req.query.kind,
    )
      ? req.query.kind
      : "all";
    const page = Math.max(1, Math.min(100000, Number(req.query.page) || 1));
    const sort = req.query.sort === "cumulative" ? "cumulative" : "latest";
    const result = store.ledger(kind, Math.floor(page), sort);
    res.json({
      ...result,
      rows: result.rows.map((row) => {
        const avatar = store.donorAvatar(row, sort);
        return {
          ...row,
          avatarUrl: avatarUrl(avatar, config),
        };
      }),
    });
  });
  app.get("/api/events", (req, res) => {
    store.rate(`sse:${fingerprint(req)}`, 60, 60000);
    if (streams.size >= 200)
      throw new AppError(503, "实时同步繁忙，请稍后重试");
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    streams.add(res);
    res.write(`data: ${JSON.stringify(store.summary())}\n\n`);
    // Keep idle streams active through the edge proxy's short read timeout.
    const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 5000);
    req.on("close", () => {
      clearInterval(heartbeat);
      streams.delete(res);
    });
  });
  app.post("/api/orders", async (req, res) => {
    if (!config.demo && (!provider || !config.webhookKeys.size))
      throw new AppError(503, "收款服务正在准备中。");
    const input = {
      amount: amount(req.body.amount),
      note: text(req.body.note || "", 100),
      requestKey: req.body.requestKey,
    };
    if (!uuid(input.requestKey)) throw new AppError(400, "订单请求编号无效");
    const exists = store.db
      .prepare("SELECT 1 FROM orders WHERE session_id=? AND request_key=?")
      .get(req.viewer.id, input.requestKey);
    if (!exists) {
      store.rate(`order-minute:${fingerprint(req)}`, 5, 60000);
      store.rate(`order-hour:${fingerprint(req)}`, 20, 3600000);
      store.rate(`order-session:${req.viewer.id}`, 12, 3600000);
    }
    const row = store.prepare(req.viewer, input, config);
    try {
      res.status(201).json(viewOrder(await syncOrder(row, true)));
    } catch (error) {
      const safe = providerFailure(error);
      console.error(
        "[purplepay] create",
        row.id,
        safe.upstreamStatus,
        safe.trace,
      );
      res
        .status(502)
        .json({ error: safe.message, order: viewOrder(store.order(row.id)) });
    }
  });
  app.get("/api/orders/:id", (req, res) => res.json(viewOrder(owner(req))));
  app.post("/api/orders/:id/refresh", async (req, res) => {
    const row = owner(req);
    store.rate(`query:${row.id}`, 20, 60000);
    res.json(viewOrder(await syncOrder(row)));
  });
  app.get("/api/orders/:id/qr", async (req, res) => {
    const row = owner(req),
      view = viewOrder(row);
    if (view.status !== "pending")
      throw new AppError(410, "二维码已结束，请查看订单状态。");
    store.rate(`qr:${row.id}`, 30, 60000);
    let svg;
    if (config.demo)
      svg = await QRCode.toString(`PURPLEPAY-DEMO:NOT-A-PAYMENT:${row.id}`, {
        type: "svg",
        margin: 2,
        color: { dark: "#272130", light: "#ffffff" },
      });
    else {
      const url = new URL(row.snapshot.checkout_url);
      if (
        url.origin !== provider.origin ||
        !/^\/checkout\/pct1_[A-Za-z0-9_-]{43}$/.test(url.pathname)
      )
        throw new AppError(502, "收款码地址校验失败");
      const token = url.pathname.split("/").pop();
      const data = await checkoutData(
        provider.origin + "/api/public/v1/checkouts/" + token,
      );
      if (
        data?.merchant_order_no !== row.id ||
        data?.payment_instructions?.payable_amount_cents !== view.payable ||
        data?.currency !== "CNY"
      )
        throw new AppError(502, "收款信息与订单不匹配");
      const payload = data.payment_instructions.collection_code_payload;
      if (typeof payload !== "string" || payload.length > 4096)
        throw new AppError(502, "收款码数据无效");
      svg = await QRCode.toString(payload, { type: "svg", margin: 2 });
    }
    res.type("image/svg+xml").send(svg);
  });
  if (config.demo) {
    app.post("/api/orders/:id/demo-confirm", (req, res) => {
      const row = owner(req);
      if (viewOrder(row).status === "expired")
        throw new AppError(409, "演示二维码已过期，请重新发起。");
      if (!row.snapshot) throw new AppError(409, "订单还未创建完成");
      if (
        !row.credited &&
        store.apply({
          ...row.snapshot,
          received_amount_cents: row.snapshot.payable_amount_cents,
          payment_status: "CONFIRMED",
          version: row.snapshot.version + 1,
        })
      )
        broadcast();
      res.json(viewOrder(store.order(row.id)));
    });
    app.post("/api/auth/demo", (req, res) => {
      const role = req.body.role === "admin" ? "admin" : "member";
      const session = store.identity(
        req.viewer,
        `demo-${role}`,
        role === "admin" ? "项目管理组" : "月光下的旅人",
        role,
      );
      setCookie(res, session);
      res.json({ ok: true });
    });
  }
  const local = (req, res, next) => {
    if (!localEnabled) throw new AppError(403, "本站未启用本地账号。");
    next();
  };
  const localUser = [
    local,
    authenticated,
    (req, res, next) => {
      if (!req.viewer.user_id.startsWith("local:"))
        throw new AppError(403, "请使用本站邮箱账号登录。");
      next();
    },
  ];
  const clientIp = (req) => req.ip || req.socket.remoteAddress;
  const mailBuckets = new Map();
  function mailRate(ip) {
    const now = Date.now();
    const bucket = mailBuckets.get(ip) ?? { tokens: 20, at: now };
    const tokens = Math.min(20, bucket.tokens + (now - bucket.at) / 180000);
    if (tokens < 1)
      throw Object.assign(new AppError(429, "发码请求过于频繁。"), {
        retryAfter: Math.ceil((1 - tokens) * 180),
      });
    if (mailBuckets.size >= 10000) {
      for (const [key, item] of mailBuckets)
        if (now - item.at >= 3600000) mailBuckets.delete(key);
      if (mailBuckets.size >= 10000 && !mailBuckets.has(ip))
        throw new AppError(429, "发码请求过于频繁。");
    }
    mailBuckets.set(ip, { tokens: tokens - 1, at: now });
  }
  for (const [path, purpose] of [
    ["register", "register"],
    ["password/reset", "reset_password"],
  ]) {
    app.post(
      "/api/auth/" + path + (purpose === "register" ? "/code" : "-code"),
      local,
      async (req, res) => {
        mailRate(fingerprint(req, false));
        res.json(await accounts.issue(purpose, req.body?.email, clientIp(req)));
      },
    );
    app.post("/api/auth/" + path, local, (req, res) => {
      store.rate("verify:" + fingerprint(req), 30, 900000);
      const result = accounts.consume(
        purpose,
        req.body ?? {},
        clientIp(req),
        req.viewer,
      );
      if (purpose === "register") setCookie(res, result);
      res.json({ ok: true });
    });
  }
  app.post("/api/auth/login", local, (req, res) => {
    store.rate("login:" + fingerprint(req), 20, 900000);
    setCookie(res, accounts.login(req.body ?? {}, req.viewer));
    res.json({ ok: true });
  });
  app.get("/api/me/profile", authenticated, (req, res) =>
    res.json(accounts.profile(req.viewer)),
  );
  app.patch("/api/me/profile", localUser, (req, res) => {
    store.rate("profile:" + req.viewer.user_id, 30, 60000);
    res.json(accounts.update(req.viewer, { name: req.body?.name }));
  });
  app.post("/api/me/password", localUser, (req, res) => {
    store.rate("password:" + req.viewer.user_id, 10, 900000);
    const next = accounts.changePassword(
      req.viewer,
      req.body?.oldPassword,
      req.body?.newPassword,
    );
    setCookie(res, next);
    res.json({ ok: true, csrf: next.csrf });
  });
  const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 524289, files: 1, fields: 0 },
  }).single("avatar");
  app.post(
    "/api/me/avatar",
    localUser,
    (req, res, next) => {
      store.rate("avatar:" + req.viewer.user_id, 10, 60000);
      // Busboy signals the limit at equality. Accept exactly 512 KiB.
      avatarUpload(req, res, (error) => {
        if (error || req.file?.size > 524288)
          return next(new AppError(400, "请上传一张不超过 512 KB 的头像。"));
        next();
      });
    },
    (req, res) => res.json(accounts.update(req.viewer, { avatar: req.file })),
  );
  app.delete("/api/me/avatar", localUser, (req, res) =>
    res.json(accounts.update(req.viewer, { avatar: null })),
  );
  app.post("/api/auth/admin", (req, res) => {
    store.rate(`admin:${fingerprint(req)}`, 5, 900000);
    if (!config.adminKey || !equal(req.body.key, config.adminKey))
      throw new AppError(401, "管理密钥不正确");
    const forumIdentity = req.viewer.user_id?.startsWith("forum:");
    setCookie(
      res,
      store.identity(
        req.viewer,
        forumIdentity ? req.viewer.user_id : "local-admin",
        forumIdentity ? req.viewer.name : "项目管理组",
        "admin",
        forumIdentity ? req.viewer.avatar : null,
        forumIdentity && req.viewer.forum_admin === 1,
      ),
    );
    res.json({ ok: true });
  });
  app.post("/api/auth/logout", (req, res) => {
    store.db.prepare("DELETE FROM sessions WHERE id=?").run(req.viewer.id);
    const session = store.createSession();
    setCookie(res, session);
    res.json({ ok: true });
  });
  app.get("/api/auth/forum/start", (req, res) => {
    if (!forumReady) throw new AppError(503, "论坛登录正在接入中");
    store.rate(`sso:${fingerprint(req)}`, 10, 60000);
    const state = randomBytes(32).toString("base64url");
    store.db.prepare("DELETE FROM sso_states WHERE expires<?").run(Date.now());
    store.db
      .prepare("INSERT INTO sso_states VALUES (?,?,?)")
      .run(state, req.viewer.id, Date.now() + 300000);
    res.redirect(
      `${config.forumUrl}/api/integrations/purplepay/authorize?state=${state}`,
    );
  });
  app.get("/api/auth/forum/callback", (req, res) => {
    if (!forumReady) throw new AppError(503, "论坛登录未启用");
    const ticket = text(req.query.ticket, 4096, 10),
      [payload, signature] = ticket.split(".");
    const expected = createHmac("sha256", config.ssoSecret)
      .update(payload)
      .digest("base64url");
    if (!equal(signature, expected))
      throw new AppError(401, "登录票据签名无效");
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    if (
      claims.iss !== config.forumUrl ||
      claims.aud !== config.publicUrl ||
      !Number.isSafeInteger(claims.exp) ||
      !Number.isSafeInteger(claims.iat) ||
      claims.exp * 1000 < Date.now() ||
      claims.iat * 1000 > Date.now() + 30000 ||
      claims.exp - claims.iat > 90 ||
      !/^[A-Za-z0-9_-]{20,100}$/.test(claims.nonce) ||
      typeof claims.sub !== "string" ||
      !/^\d+$/.test(claims.sub)
    )
      throw new AppError(401, "登录票据已失效或不属于本站");
    const state = store.db
      .prepare(
        "SELECT * FROM sso_states WHERE state=? AND session_id=? AND expires>?",
      )
      .get(claims.state, req.viewer.id, Date.now());
    if (!state) throw new AppError(401, "登录状态已失效，请从本站重新登录");
    const name = text(claims.name, 60, 1);
    // The forum signs a sanitized avatar filename, never an arbitrary image URL.
    const avatar =
      typeof claims.avatar === "string" &&
      /^[a-f0-9]{32}\.png$/.test(claims.avatar)
        ? claims.avatar
        : null;
    store.transaction(() => {
      store.db.prepare("DELETE FROM sso_used WHERE expires<?").run(Date.now());
      if (
        store.db
          .prepare("SELECT 1 FROM sso_used WHERE nonce=?")
          .get(claims.nonce)
      )
        throw new AppError(401, "登录票据已使用");
      store.db
        .prepare("INSERT INTO sso_used VALUES (?,?)")
        .run(claims.nonce, claims.exp * 1000);
      store.db
        .prepare("DELETE FROM sso_states WHERE state=?")
        .run(claims.state);
    });
    setCookie(
      res,
      store.identity(
        req.viewer,
        `forum:${claims.sub}`,
        name,
        config.forumAdminIds.includes(claims.sub) ? "admin" : "member",
        avatar,
        claims.forum_admin === true,
      ),
    );
    res.redirect("/");
  });
  app.get("/api/receipts", (req, res) =>
    res.json({ rows: store.receipts(), canView: Boolean(req.viewer.user_id) }),
  );
  app.get("/api/receipts/:id/file", authenticated, (req, res) => {
    const row = store.db
      .prepare("SELECT * FROM withdrawals WHERE id=?")
      .get(req.params.id);
    if (!row) throw new AppError(404, "凭证不存在");
    res.set({
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
    });
    res.type(row.mime).send(Buffer.from(row.file));
  });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 6, fieldSize: 4096 },
  });
  app.post(
    "/api/admin/withdrawals",
    admin,
    upload.single("receipt"),
    (req, res) => {
      store.rate(`withdrawal:${req.viewer.id}`, 15, 60000);
      const file = req.file;
      if (!file || file.buffer.length < 8)
        throw new AppError(400, "请上传 PNG、JPG 或 PDF 凭证（不超过 5 MB）。");
      const bytes = file.buffer;
      const mime = bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          ? "image/jpeg"
          : bytes.subarray(0, 5).toString() === "%PDF-"
            ? "application/pdf"
            : null;
      if (!mime || mime !== file.mimetype)
        throw new AppError(
          400,
          "凭证格式不匹配，请使用 PNG、JPG 或 PDF 文件。",
        );
      file.originalname = text(
        Buffer.from(file.originalname, "latin1").toString("utf8"),
        180,
        1,
      );
      const input = {
        amount: amount(Number(req.body.amount), 100000000),
        title: text(req.body.title, 60, 2),
        description: text(req.body.description, 1000, 5),
        category: text(req.body.category, 20, 1),
        requestKey: req.body.requestKey,
      };
      if (!uuid(input.requestKey)) throw new AppError(400, "请求编号无效");
      const id = store.withdraw(req.viewer, input, file);
      broadcast();
      res.status(201).json({ id, ...store.summary() });
    },
  );
  app.get("/api/admin/dashboard", admin, (req, res) => {
    const days = Number(req.query.days || 7);
    if (![7, 30, 90].includes(days))
      throw new AppError(400, "请选择 7、30 或 90 天");
    res.json(dashboard(store, days));
  });
  app.patch("/api/admin/project", admin, (req, res) => {
    const current = store.getMeta("project");
    let fluidPatch;
    try {
      fluidPatch = validateFluidSettingsPatch(req.body);
    } catch (error) {
      throw new AppError(400, error.message);
    }
    if (
      req.body.flightEnabled !== undefined &&
      typeof req.body.flightEnabled !== "boolean"
    )
      throw new AppError(400, "彩蛋开关必须为布尔值");
    const theme = req.body.theme ?? current.theme ?? "dark";
    if (!["dark", "light"].includes(theme))
      throw new AppError(400, "请选择有效的默认主题");
    const vessel = req.body.vessel ?? current.vessel ?? "auto";
    if (vessel !== "auto" && !vessels.some((item) => item.id === vessel))
      throw new AppError(400, "请选择已有容器");
    const input = {
      ...fluidPatch,
      name: text(req.body.name, 40, 2),
      title: text(req.body.title, 50, 2),
      goal: amount(req.body.goal, 100000000000),
      skin: req.body.skin,
      theme,
      vessel,
      revision: req.body.revision,
      intro: text(req.body.intro ?? store.getMeta("project").intro ?? "", 120),
      notice: text(
        req.body.notice ?? store.getMeta("project").notice ?? "",
        200,
      ),
      about: text(req.body.about ?? current.about ?? "", 20000),
      flightEnabled: req.body.flightEnabled ?? current.flightEnabled ?? false,
      paymentNoticeTitle: text(
        req.body.paymentNoticeTitle ??
          current.paymentNoticeTitle ??
          paymentNoticeDefaults.paymentNoticeTitle,
        60,
        1,
      ),
      paymentNoticeBody: text(
        req.body.paymentNoticeBody ??
          current.paymentNoticeBody ??
          paymentNoticeDefaults.paymentNoticeBody,
        2000,
        1,
      ),
    };
    if (!skins.some((skin) => skin.id === input.skin))
      throw new AppError(400, "请选择已有皮肤");
    store.updateProject(req.viewer, input);
    broadcast();
    res.json(store.summary());
  });
  app.get("/api/admin/audit", admin, (req, res) =>
    res.json({
      rows: store.db
        .prepare("SELECT * FROM audit ORDER BY created DESC LIMIT 100")
        .all(),
    }),
  );
  const memberView = (req) => ({
    rows: store
      .members(config)
      .filter((row) => matchesMember(row, String(req.query.q ?? "")))
      .map((row) => ({
        ...row,
        self: Boolean(req.viewer.user_id && row.id === req.viewer.user_id),
      })),
  });
  app.get("/api/admin/members", admin, (req, res) => res.json(memberView(req)));
  app.post("/api/admin/members", admin, (req, res) => {
    store.rate(`admin-member:${req.viewer.id}`, 30, 60000);
    const target = text(req.body?.target, 24, 1);
    store.grantAdmin(req.viewer, target);
    res.json(memberView(req));
  });
  app.post("/api/admin/members/revoke", admin, (req, res) => {
    store.rate(`admin-member:${req.viewer.id}`, 30, 60000);
    const id = text(req.body.id, 80, 3);
    store.revokeAdmin(req.viewer, id, config.forumAdminIds);
    res.json(memberView(req));
  });
  for (const action of ["role", "status", "kick"]) {
    app.post("/api/admin/members/" + action, admin, (req, res) => {
      store.rate("admin-member:" + req.viewer.id, 30, 60000);
      accounts.manage(
        req.viewer,
        text(req.body?.id, 80, 3),
        action,
        action === "role"
          ? req.body.role
          : action === "status"
            ? req.body.disabled
            : undefined,
      );
      res.json(memberView(req));
    });
  }
  const settleInFlight = new Map();
  async function readRawUnmatchedCredits() {
    if (config.demo) return store.ensureDemoSuspected();
    if (!provider)
      throw new AppError(503, "收款服务尚未就绪，暂时无法读取疑似款项。");
    const response = await provider.listUnmatchedCredits();
    return Array.isArray(response?.items) ? response.items : [];
  }
  async function suspectedCreditsView() {
    const rawCredits = await readRawUnmatchedCredits();
    return buildSuspectedCreditsView({
      rawCredits,
      unpaidOrders: store.unpaidOrdersForReconcile(),
      forumUsers: store.forumUsers(config),
      ignoredMap: store.ignoredCreditsMap(),
    });
  }
  app.get("/api/admin/unmatched-credits", admin, async (req, res) => {
    store.rate(`admin-reconcile-read:${req.viewer.id}`, 60, 60000);
    res.json(await suspectedCreditsView());
  });
  app.post(
    "/api/admin/unmatched-credits/:ledgerEntryId/ignore",
    admin,
    async (req, res) => {
      store.rate(`admin-reconcile:${req.viewer.id}`, 30, 60000);
      const ledgerEntryId = req.params.ledgerEntryId;
      if (!UUID.test(ledgerEntryId))
        throw new AppError(400, "流水编号格式不正确。");
      const note = text(req.body?.note || "", 120);
      store.ignoreCredit(req.viewer, ledgerEntryId, note);
      res.json(await suspectedCreditsView());
    },
  );
  app.post(
    "/api/admin/unmatched-credits/:ledgerEntryId/restore",
    admin,
    async (req, res) => {
      store.rate(`admin-reconcile:${req.viewer.id}`, 30, 60000);
      const ledgerEntryId = req.params.ledgerEntryId;
      if (!UUID.test(ledgerEntryId))
        throw new AppError(400, "流水编号格式不正确。");
      store.restoreCredit(req.viewer, ledgerEntryId);
      res.json(await suspectedCreditsView());
    },
  );
  app.post(
    "/api/admin/unmatched-credits/:ledgerEntryId/settle",
    admin,
    async (req, res) => {
      store.rate(`admin-reconcile-settle:${req.viewer.id}`, 20, 60000);
      const ledgerEntryId = req.params.ledgerEntryId;
      if (!UUID.test(ledgerEntryId))
        throw new AppError(400, "流水编号格式不正确。");
      if (settleInFlight.has(ledgerEntryId))
        throw new AppError(409, "该笔流水正在入池处理中，请稍候。");

      const mode = req.body?.mode;
      if (!["order", "forum", "anonymous"].includes(mode))
        throw new AppError(400, "请选择有效的归属方式。");
      const orderId =
        mode === "order" ? String(req.body?.orderId || "") : undefined;
      if (mode === "order" && !uuid(orderId))
        throw new AppError(400, "请选择有效的待付订单。");
      const rawDonorId = req.body?.donorId;
      const donorId =
        typeof rawDonorId === "string" && rawDonorId.trim()
          ? rawDonorId.trim()
          : null;
      if (mode === "forum" && !donorId)
        throw new AppError(400, "请选择要绑定的站点用户。");
      const note =
        req.body?.note !== undefined
          ? text(String(req.body.note), 100)
          : undefined;
      const reason = text(String(req.body?.reason || ""), 200);

      const job = (async () => {
        const existing = store.manualSettlement(ledgerEntryId);
        if (existing) {
          let prevOrder = store.order(existing.order_id);
          if (
            !config.demo &&
            provider &&
            prevOrder?.provider_id &&
            prevOrder.credited === 0
          ) {
            try {
              const latest = await provider.getOrder(prevOrder.provider_id);
              if (store.apply(orderSnapshot(latest, provider.origin)))
                broadcast();
              prevOrder = store.order(prevOrder.id);
            } catch {
              /* Proceed to retry settlement with the same operation_id if PerPay has not settled yet. */
            }
          }
          if (prevOrder && prevOrder.credited > 0) {
            return {
              ok: true,
              alreadySettled: true,
              settledAmount: prevOrder.credited,
              donorName: prevOrder.name,
              orderId: prevOrder.id,
              pool: store.summary(),
              ...(await suspectedCreditsView()),
            };
          }
        }

        const rawCredits = await readRawUnmatchedCredits();
        const credit = rawCredits.find(
          (item) => item.ledger_entry_id === ledgerEntryId,
        );
        if (!credit)
          throw new AppError(
            404,
            "未找到该笔待归属款项，可能已处理或已自动入账，请刷新列表。",
          );
        if (
          credit.currency !== "CNY" ||
          !Number.isSafeInteger(credit.amount_cents) ||
          credit.amount_cents < 1
        )
          throw new AppError(422, "该笔流水的币种或金额无效，无法转化入池。");

        const plan = store.prepareManualSettlement(
          req.viewer,
          {
            ledgerEntryId,
            amountCents: credit.amount_cents,
            mode,
            orderId,
            donorId,
            note,
          },
          config,
        );

        if (config.demo) {
          const current = store.order(plan.order.id);
          const base = current.snapshot || {
            order_id: current.provider_id || randomUUID(),
            merchant_order_no: current.id,
            currency: "CNY",
            requested_amount_cents: current.amount,
            payable_amount_cents: current.amount,
            received_amount_cents: null,
            payment_status: "UNPAID",
            payment_basis: "NONE",
            refund_status: "NONE",
            version: 1,
            checkout_status: "CLOSED",
            expires_at: new Date(current.created + 600000).toISOString(),
          };
          const changed = store.apply({
            ...base,
            received_amount_cents: credit.amount_cents,
            payment_status: "CONFIRMED",
            payment_basis: "MANUAL",
            checkout_status: "CLOSED",
            version: current.snapshot ? base.version + 1 : 1,
          });
          store.consumeDemoCredit(ledgerEntryId);
          if (changed) broadcast();
        } else {
          let current = store.order(plan.order.id);
          if (!current.provider_id) {
            const created = await provider.createOrder(current.request);
            store.apply(orderSnapshot(created, provider.origin));
            current = store.order(current.id);
          }
          if (
            plan.createdNewOrder ||
            current.snapshot?.checkout_status === "OPEN"
          ) {
            try {
              const closed = await provider.closeOrder(current.provider_id);
              store.apply(orderSnapshot(closed, provider.origin));
              current = store.order(current.id);
            } catch {
              /* Already closed or expired; continue to manual settlement. */
            }
          }
          const perpayReason = [
            `PurplePay 管理员 ${req.viewer.name} 手动归属`,
            mode === "order"
              ? `关联订单 ${current.id}`
              : mode === "forum"
                ? `绑定站点用户 ${current.name}`
                : "转为独立匿名捐赠",
            reason,
          ]
            .filter(Boolean)
            .join(" · ")
            .replace(/\p{Cc}/gu, " ")
            .trim()
            .slice(0, 240);
          await provider.settleManually({
            financial_operation_id: plan.operationId,
            order_id: current.provider_id,
            ledger_entry_id: ledgerEntryId,
            reason: perpayReason,
          });
          const confirmed = await provider.getOrder(current.provider_id);
          const changed = store.apply(
            orderSnapshot(confirmed, provider.origin),
          );
          if (changed) broadcast();
        }

        const settledOrder = store.order(plan.order.id);
        if (!settledOrder || settledOrder.credited <= 0)
          throw new AppError(
            502,
            "收款服务尚未确认该笔手动归属，请稍后刷新核对。",
          );
        store.recordManualAudit(req.viewer, {
          ledgerEntryId,
          operationId: plan.operationId,
          orderId: settledOrder.id,
          providerOrderId: settledOrder.provider_id,
          amountCents: settledOrder.credited,
          mode,
          donorId: settledOrder.donor_id,
          donorName: settledOrder.name,
        });
        return {
          ok: true,
          settledAmount: settledOrder.credited,
          donorName: settledOrder.name,
          orderId: settledOrder.id,
          pool: store.summary(),
          ...(await suspectedCreditsView()),
        };
      })();

      settleInFlight.set(ledgerEntryId, job);
      try {
        res.json(await job);
      } finally {
        settleInFlight.delete(ledgerEntryId);
      }
    },
  );
  app.get("/api/me/orders", authenticated, (req, res) =>
    res.json({
      rows: store.db
        .prepare(
          "SELECT id FROM orders WHERE user_id=? ORDER BY created DESC LIMIT 100",
        )
        .all(req.viewer.user_id)
        .map(({ id }) => viewOrder(store.order(id))),
    }),
  );
  app.use("/api", (_req, res) => res.status(404).json({ error: "接口不存在" }));
  if (existsSync(resolve("dist/index.html"))) {
    const distDir = resolve("dist");
    const hashedAsset =
      /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|png|webp|svg|jpg|jpeg)$/;
    app.use(
      express.static(distDir, {
        etag: true,
        lastModified: true,
        cacheControl: false,
        index: false,
        setHeaders(res, filePath) {
          const rel = "/" + relative(distDir, filePath).replaceAll("\\", "/");
          res.set("Vary", "Accept-Encoding");
          if (hashedAsset.test(rel)) {
            res.set("Cache-Control", "public, max-age=31536000, immutable");
          } else if (rel === "/favicon.svg" || rel.startsWith("/music/")) {
            res.set(
              "Cache-Control",
              "public, max-age=604800, stale-while-revalidate=86400",
            );
          } else {
            res.set("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.get("/{*path}", (req, res) => {
      let decoded = req.path;
      try {
        decoded = decodeURIComponent(req.path);
      } catch {
        return res.status(400).end();
      }
      const normalized = decoded.replaceAll("\\", "/");
      const segments = normalized.split("/").filter(Boolean);
      if (
        normalized.startsWith("/assets/") ||
        normalized.startsWith("/music/") ||
        segments.some((seg) => seg.includes("."))
      ) {
        return res.status(404).end();
      }
      res.set({
        "Cache-Control": "no-cache",
        Vary: "Accept-Encoding",
      });
      res.sendFile(resolve("dist/index.html"), {
        cacheControl: false,
        etag: true,
        lastModified: true,
      });
    });
  }
  app.use((_req, res) => res.status(404).end());
  app.use((error, req, res, _next) => {
    res.set("Cache-Control", "no-store");
    const status =
      error.status || (error instanceof multer.MulterError ? 400 : 500);
    if (
      (status >= 500 && !req.path.startsWith("/api/auth/")) ||
      req.path === "/webhooks/perpay"
    )
      console.error(
        "[purplepay]",
        req.path === "/webhooks/perpay"
          ? `webhook ${status}`
          : "request failed",
        error instanceof ProviderError
          ? [error.upstreamStatus, error.trace]
          : status,
      );
    if (status === 429) res.set("Retry-After", String(error.retryAfter ?? 60));
    res.status(status).json({
      error:
        error instanceof AppError
          ? error.message
          : error instanceof multer.MulterError
            ? "附件超过限制，请上传一个不超过 5 MB 的文件。"
            : status === 400
              ? "请求格式不正确。"
              : "服务暂时不可用，请稍后重试。",
    });
  });
  return {
    app,
    broadcast,
    close: () => {
      for (const stream of streams) stream.end();
      streams.clear();
    },
  };
}
