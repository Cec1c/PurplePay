import { validateFluidSettingsPatch } from "../../shared/fluidSettings.ts";
import QRCode from "qrcode";
import { matchesMember } from "../../shared/memberSearch.ts";
import {
  seedData,
  storageKey,
  paymentTarget,
  type DemoState,
  type User,
  type DemoOrder,
} from "./seedData.ts";
import { localFile } from "./files.ts";
import {
  summary,
  ledger,
  dashboard,
  postDonation,
  unmatched,
} from "./ledger.ts";
import type { Project, MemberProfile } from "../types.ts";

type Input = Record<string, unknown>;
type Context = {
  state: DemoState;
  tab: string;
  now: number;
  user: User | undefined;
  input: Input;
};
const fail = (message: string): never => {
  throw new Error(message);
};
function required(value: unknown, max = 100) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    throw new Error("请检查填写内容。");
  return value.trim();
}
function amount(value: unknown, max = 500000) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 100 ||
    value > max
  )
    throw new Error("金额超出允许范围。");
  return value;
}
async function password(value: unknown, salt: string) {
  if (
    typeof value !== "string" ||
    value.length < 8 ||
    value.length > 128 ||
    value.includes("\0")
  )
    throw new Error("请输入 8–128 位演示密码。");
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.encode(value),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const digest = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: bytes.encode(salt),
      iterations: 100000,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
function revoke(s: DemoState, id: string, except = "") {
  for (const [key, value] of Object.entries(s.sessions))
    if (value === id && key !== except) delete s.sessions[key];
}
function auth(ctx: Context, path: string) {
  const { state: s, tab, input: b, now } = ctx;
  function login(user: User) {
    if (user.disabled) throw new Error("演示账号已禁用。");
    s.sessions[tab] = user.id;
    for (const order of s.orders)
      if (order.owner === tab) order.owner = user.id;
    return { ok: true };
  }
  if (path === "/auth/logout") {
    delete s.sessions[tab];
    return { ok: true };
  }
  if (path === "/auth/demo")
    return login(
      s.users.find(
        (u) => u.id === (b.role === "admin" ? "local:demo-0" : "local:demo-1"),
      ) ?? fail("找不到演示身份"),
    );
  return emailAuth();
  async function emailAuth() {
    const email = required(b.email, 254).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      throw new Error("请输入格式正确的演示邮箱。");
    const existing = s.users.find((u) => u.email === email);
    if (path === "/auth/login") {
      if (
        !existing?.password ||
        existing.password !== (await password(b.password, existing.id))
      )
        throw new Error("邮箱或演示密码不正确。");
      return login(existing);
    }
    const flow = path.startsWith("/auth/register") ? "register" : "reset";
    if (flow === "register" && existing)
      throw new Error("此邮箱已注册，请登录。");
    if (flow === "reset" && !existing)
      throw new Error("请先在本浏览器注册一个演示账号。");
    if (
      path === "/auth/register/code" ||
      path === "/auth/password/reset-code"
    ) {
      const code = String(
        crypto.getRandomValues(new Uint32Array(1))[0] % 1000000,
      ).padStart(6, "0");
      const id = crypto.randomUUID();
      s.challenges[tab] = { id, email, code, flow, expires: now + 600000 };
      return {
        challengeId: id,
        expiresIn: 600,
        retryAfter: 60,
        demoCode: code,
      };
    }
    if (!["/auth/register", "/auth/password/reset"].includes(path))
      throw new Error("演示不使用管理密钥。");
    const check = s.challenges[tab];
    if (
      !check ||
      check.flow !== flow ||
      check.email !== email ||
      check.id !== b.challengeId ||
      check.expires <= now ||
      check.code !== b.code
    )
      throw new Error("请检查验证码或重新发送。");
    delete s.challenges[tab];
    if (existing) {
      existing.password = await password(b.password, existing.id);
      revoke(s, existing.id);
      return { ok: true };
    }
    const id = "local:" + crypto.randomUUID();
    const user: User = {
      id,
      email,
      name: required(b.name, 32),
      password: await password(b.password, id),
      role: "member",
      disabled: false,
      avatarUrl: null,
      updated: now,
      createdAt: now,
    };
    s.users.push(user);
    return login(user);
  }
}
async function profile(
  ctx: Context,
  path: string,
  method: string,
  body: unknown,
) {
  const { state: s, user, tab, input: b, now } = ctx;
  if (!user) throw new Error("请先登录。");
  if (path === "/me/orders")
    return { rows: s.orders.filter((o) => o.owner === user.id) };
  if (path === "/me/profile" && method === "PATCH")
    user.name = required(b.name, 32);
  if (path === "/me/password") {
    if (
      !user.password ||
      user.password !== (await password(b.oldPassword, user.id))
    )
      throw new Error("请用自己注册的演示账号和原密码修改。");
    user.password = await password(b.newPassword, user.id);
    revoke(s, user.id, tab);
  }
  if (path === "/me/avatar") {
    user.avatarUrl =
      method === "DELETE"
        ? null
        : await localFile((body as FormData).get("avatar") as File, true);
  }
  if (method !== "GET") user.updated = now;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatarUrl: user.avatarUrl,
    authType: "local",
    createdAt: user.createdAt,
  };
}
async function orders(ctx: Context, path: string, method: string) {
  const { state: s, tab, input: b, now, user } = ctx;
  const owner = user?.id ?? tab;
  let order: DemoOrder | undefined;
  if (path === "/orders" && method === "POST") {
    const key = required(b.requestKey);
    order = s.orders.find((o) => o.owner === owner && o.key === key);
    if (!order) {
      const value = amount(b.amount);
      order = {
        id: crypto.randomUUID(),
        owner,
        donorId: user?.id ?? null,
        key,
        name: user?.name ?? "热心支持者——" + crypto.randomUUID().slice(0, 8),
        amount: value,
        payable: value,
        received: 0,
        note: String(b.note ?? "").slice(0, 100),
        status: "pending",
        created: now,
        expires: now + 600000,
        qrUrl: null,
        checkoutUrl: null,
      };
      s.orders.unshift(order);
    }
  } else
    order = s.orders.find(
      (o) => o.id === path.split("/")[2] && o.owner === owner,
    );
  if (!order) throw new Error("未找到这笔演示订单。");
  if (order.status === "pending" && now >= order.expires)
    order.status = "expired";
  if (path.endsWith("/demo-confirm") && method === "POST" && !order.received) {
    if (order.status !== "pending") throw new Error("演示订单已过期。");
    postDonation(s, order.amount, now, order.donorId, order.note, order);
  }
  return {
    ...order,
    qrUrl:
      order.status === "pending"
        ? await QRCode.toDataURL(paymentTarget, { width: 360, margin: 3 })
        : null,
  };
}
function members(ctx: Context, path: string, q: string) {
  const { state: s, input: b, user, now } = ctx;
  if (path !== "/admin/members") {
    const target = s.users.find((u) => u.id === b.id);
    if (!target || target === user || target.id === "local:demo-0")
      throw new Error("此演示身份受保护。");
    if (path.endsWith("/role") && (b.role === "admin" || b.role === "member"))
      target.role = b.role;
    else if (path.endsWith("/status") && typeof b.disabled === "boolean")
      target.disabled = b.disabled;
    else if (!path.endsWith("/kick")) throw new Error("成员操作无效。");
    if (target.disabled || path.endsWith("/kick")) revoke(s, target.id);
    target.updated = now;
  }
  const rows: MemberProfile[] = s.users.map((u) => ({
    id: u.id,
    email: u.email,
    disabled: u.disabled,
    authType: "local",
    name: u.name,
    avatarUrl: u.avatarUrl,
    role: u.role,
    uid: null,
    updated: u.updated,
    self: u === user,
    pending: false,
    envAdmin: u.id === "local:demo-0",
    forumAdmin: false,
  }));
  return { rows: rows.filter((row) => matchesMember(row, q)) };
}
function credits(ctx: Context, path: string) {
  const { state: s, user, input: b, now } = ctx;
  if (path === "/admin/unmatched-credits") return unmatched(s);
  const [, , , id, action] = path.split("/");
  const credit = s.credits.find((c) => c.ledgerEntryId === id);
  if (!credit) throw new Error("这笔款项已处理，请刷新。");
  if (action === "ignore" || action === "restore") {
    credit.ignored = action === "ignore";
    credit.ignoredAt = credit.ignored ? now : null;
    credit.ignoredActor = credit.ignored ? user!.name : null;
    credit.ignoredNote = credit.ignored ? String(b.note ?? "") : "";
    return unmatched(s);
  }
  if (
    action !== "settle" ||
    credit.ignored ||
    !["order", "forum", "anonymous"].includes(String(b.mode))
  )
    throw new Error("请选择待核对款项。");
  const order =
    b.mode === "order"
      ? s.orders.find((o) => o.id === b.orderId && !o.received)
      : undefined;
  if (b.mode === "order" && !order) throw new Error("请选择有效订单。");
  const donorId =
    b.mode === "anonymous"
      ? null
      : typeof b.donorId === "string"
        ? b.donorId
        : (order?.donorId ?? null);
  if ((b.mode === "forum" || donorId) && !s.users.some((u) => u.id === donorId))
    throw new Error("请选择站点成员。");
  const donorName = postDonation(
    s,
    credit.amountCents,
    now,
    donorId,
    String(b.note ?? order?.note ?? ""),
    order,
  );
  s.credits = s.credits.filter((c) => c !== credit);
  return { ...unmatched(s), settledAmount: credit.amountCents, donorName };
}
async function admin(
  ctx: Context,
  path: string,
  query: URLSearchParams,
  method: string,
  body: unknown,
) {
  const { state: s, user, input: b, now } = ctx;
  if (user?.role !== "admin") throw new Error("请切换到演示管理员。");
  if (path === "/admin/dashboard")
    return dashboard(s, Number(query.get("days") ?? 7), now);
  if (path.startsWith("/admin/members"))
    return members(ctx, path, query.get("q") ?? "");
  if (path.startsWith("/admin/unmatched-credits")) return credits(ctx, path);
  if (path === "/admin/project" && method === "PATCH") {
    if (b.revision !== s.project.revision)
      throw new Error("项目已更新，请刷新。");
    const patch = body as Project;
    s.project = {
      ...s.project,
      ...patch,
      ...validateFluidSettingsPatch(patch),
      name: required(b.name, 40),
      title: required(b.title, 50),
      goal: amount(b.goal, 100000000000),
      revision: s.project.revision + 1,
    };
    return summary(s);
  }
  if (
    path === "/admin/withdrawals" &&
    method === "POST" &&
    body instanceof FormData
  ) {
    const key = required(body.get("requestKey"));
    const previous = s.receipts.find((r) => r.requestKey === key);
    if (previous) return { id: previous.id, ...summary(s) };
    const value = amount(Number(body.get("amount")), 100000000);
    if (value > summary(s).balance) throw new Error("资金池余额不足。");
    const file = body.get("receipt") as File;
    const fileUrl = await localFile(file, false);
    const id = crypto.randomUUID();
    s.receipts.unshift({
      id,
      requestKey: key,
      amount: value,
      actor: user.name,
      created: now,
      category: required(body.get("category")),
      title: required(body.get("title")),
      description: required(body.get("description"), 1000),
      fileUrl,
      filename:
        file.type === "application/pdf" ? "receipt.pdf" : "receipt.webp",
      mime: fileUrl.split(";")[0].slice(5),
    });
    return { id, ...summary(s) };
  }
  throw new Error("没有对应的演示管理功能。");
}

export function createMockServer(
  storage: Pick<Storage, "getItem" | "setItem">,
  tab: string,
  broadcast: (value: ReturnType<typeof summary>) => void = () => {},
) {
  async function handle(url: string, method = "GET", body?: unknown) {
    const [path, params] = url.split("?");
    const query = new URLSearchParams(params);
    const raw = storage.getItem(storageKey);
    const now = Date.now();
    const s: DemoState = raw ? JSON.parse(raw) : seedData(now);
    const user = s.users.find((u) => u.id === s.sessions[tab] && !u.disabled);
    const ctx: Context = {
      state: s,
      user,
      tab,
      input: (body ?? {}) as Input,
      now,
    };
    const write = method !== "GET";
    if (write) s.updatedAt = Math.max(now, s.updatedAt + 1);
    let result: unknown;
    if (path === "/bootstrap")
      result = {
        ...summary(s),
        mode: "demo",
        csrf: tab + ":" + (user?.id ?? "guest"),
        authMode: "local",
        paymentReady: true,
        mailReady: true,
        allowRegistration: true,
        forumReady: false,
        forumUrl: "",
        viewer: {
          name: user?.name ?? "热心支持者",
          authenticated: !!user,
          role: user?.role ?? "guest",
          avatarUrl: user?.avatarUrl ?? null,
          authType: user ? "local" : null,
        },
      };
    else if (path === "/pool") result = summary(s);
    else if (path === "/demo/inject" && method === "POST") {
      const value = amount(ctx.input.amount);
      if (![1000, 5000, 20000].includes(value))
        throw new Error("请选择预设演示金额。");
      postDonation(s, value, now, user?.id ?? null, "流体体验");
      result = { received: value };
    } else if (path === "/ledger") result = ledger(s, query);
    else if (path === "/receipts") result = { rows: s.receipts, canView: true };
    else if (path.startsWith("/auth/") && write) result = await auth(ctx, path);
    else if (path.startsWith("/me/"))
      result = await profile(ctx, path, method, body);
    else if (path.startsWith("/orders"))
      result = await orders(ctx, path, method);
    else if (path.startsWith("/admin/"))
      result = await admin(ctx, path, query, method, body);
    else throw new Error("静态演示不支持该操作。");
    if (!raw || write) {
      try {
        storage.setItem(storageKey, JSON.stringify(s));
      } catch {
        throw new Error("浏览器存储空间不足，请缩小文件或重置演示。");
      }
      if (write) broadcast(summary(s));
    }
    return result;
  }
  // Serialize read-modify-write operations, including asynchronous image and QR conversion.
  let pending: Promise<unknown> = Promise.resolve();
  return (path: string, method = "GET", body?: unknown) => {
    const run = () => handle(path, method, body);
    const task = pending.then(run, run);
    pending = task.catch(() => undefined);
    return task;
  };
}
let server: ReturnType<typeof createMockServer> | undefined;
export function request(path: string, method: string, body: unknown) {
  if (!server) {
    const tab = sessionStorage.getItem(storageKey) ?? crypto.randomUUID();
    sessionStorage.setItem(storageKey, tab);
    server = createMockServer(localStorage, tab, (pool) =>
      window.dispatchEvent(
        new CustomEvent("purplepay:demo-pool", { detail: pool }),
      ),
    );
  }
  const run = () => server!(path, method, body);
  return navigator.locks ? navigator.locks.request(storageKey, run) : run();
}
export function resetDemo() {
  for (const key of [
    storageKey,
    "purplepay.pending",
    "purplepay.user.theme",
    "purplepay.user.vessel",
    "purplepay.skin",
  ])
    localStorage.removeItem(key);
  sessionStorage.removeItem(storageKey);
  localStorage.removeItem("purplepay.server.theme");
  history.replaceState(null, "", import.meta.env.BASE_URL);
  location.reload();
}
