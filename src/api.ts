import { QueryCache } from "../shared/queryCache";
import { clearPersistedPoolCache } from "./persistentCache";
export const staticDemo = import.meta.env.VITE_STATIC_DEMO === "1";
export function connectDemoPool(
  listener: (pool: import("./types").Pool) => void,
) {
  const handler = (event: Event) => listener((event as CustomEvent).detail);
  window.addEventListener("purplepay:demo-pool", handler);
  return () => window.removeEventListener("purplepay:demo-pool", handler);
}
const queries = new QueryCache();
export const invalidateQueries = () => queries.invalidate();
export const peekQuery = <T>(path: string) => queries.peek<T>(path, 30000);
export const peekStaleQuery = <T>(path: string) =>
  queries.peekAny<T>(path, 30000);
export const seedQuery = <T>(path: string, value: T, at = 0) =>
  queries.seed<T>(path, value, at);
export const readQuery = <T>(path: string) =>
  queries.get<T>(path, (signal) => api<T>(path, "GET", undefined, signal));
export const readFreshQuery = <T>(path: string) =>
  queries.get<T>(path, (signal) => api<T>(path, "GET", undefined, signal), {
    force: true,
  });
let csrf = "";
export function setCsrf(value: string) {
  if (csrf && value !== csrf) invalidateQueries();
  csrf = value;
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public data?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  if (method !== "GET") {
    invalidateQueries();
    if (path.startsWith("/auth/") || path.startsWith("/me/"))
      clearPersistedPoolCache();
  }
  if (staticDemo) {
    signal?.throwIfAborted();
    const { request } = await import("./demo/mockServer");
    const result = await request(path, method, body);
    if (method !== "GET") invalidateQueries();
    signal?.throwIfAborted();
    return result as T;
  }
  const form = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: {
      ...(method !== "GET" ? { "X-CSRF-Token": csrf } : {}),
      ...(!form && body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
    },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000),
  });
  const rawText = await response.text().catch((error) => {
    if (error?.name === "AbortError") throw error;
    // Chromium may report a canceled response stream as a generic TypeError.
    signal?.throwIfAborted();
    return "";
  });
  let data: unknown = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }
  if (method !== "GET" || response.status === 401 || response.status === 403) {
    invalidateQueries();
    if (response.status === 401 || response.status === 403) {
      clearPersistedPoolCache();
    }
  }
  if (!response.ok) {
    const errObj =
      data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : undefined;
    const msg =
      typeof errObj?.error === "string"
        ? errObj.error
        : `请求失败（HTTP ${response.status}），请重试`;
    const retry = Number(response.headers.get("Retry-After"));
    if (errObj && retry > 0) errObj.retryAfter = retry;
    throw new ApiError(msg, response.status, errObj);
  }
  if (!data || typeof data !== "object") {
    throw new ApiError(
      `入口未返回有效数据（HTTP ${response.status}）`,
      response.status,
    );
  }
  return data as T;
}
export const money = (cents: number, decimals = 2) =>
  (cents / 100).toLocaleString("zh-CN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
export function cents(value: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export const date = (time: number) =>
  new Date(time)
    .toLocaleDateString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
    .replaceAll("/", ".");
export function ago(time: number) {
  const minutes = Math.max(1, Math.floor((Date.now() - time) / 60000));
  return minutes < 60
    ? `${minutes} 分钟前`
    : minutes < 1440
      ? `${Math.floor(minutes / 60)} 小时前`
      : `${Math.floor(minutes / 1440)} 天前`;
}
