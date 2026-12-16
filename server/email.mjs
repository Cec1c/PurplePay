import { DemoError as AppError } from "./perpay.mjs";
export function normalizeEmail(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  const [local, domain, ...extra] = raw.split("@");
  if (
    !/^[!-~]{3,254}$/.test(raw) ||
    extra.length ||
    !domain?.includes(".") ||
    local.length > 64 ||
    !/^[-a-z0-9.!#$%&'*+/=?^_`{|}~]+$/i.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    domain
      .split(".")
      .some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  )
    throw new AppError(400, "请输入有效的邮箱地址。");
  return raw.toLowerCase();
}
