# 外部论坛一次性登录票据

[返回首页](../README.md) · [账号与支付边界](INTEGRATION.md) · [配置样例](../.env.example)

论坛负责确认「这个浏览器当前登录的是谁」。PurplePay 负责自己的会话、成员授权和账本。双方只通过 HTTPS 传递有效期 60 秒的一次性票据，论坛无需提供密码、邮箱或数据库访问权。

## 1 · 对齐双方配置

先用 `both` 保留本地登录。确认接入无误后，可设为 `forum` 仅显示论坛登录，`local` 可关闭论坛入口。用 `openssl rand -hex 32` 生成一把独立密钥，安全分发给两端后端。按 UTF-8 字符串直接作为 HMAC 密钥使用，双方都不要再做十六进制解码。

```dotenv
PURPLEPAY_AUTH_MODE=both
PURPLEPAY_PUBLIC_URL=https://pool.example.com
PURPLEPAY_FORUM_URL=https://forum.example.com
PURPLEPAY_SSO_SECRET=<替换为双方共享的随机字符串>
PURPLEPAY_FORUM_ADMIN_IDS=
```

两端地址都用 HTTPS 来源，端口需要时显式填写，去掉尾斜杠。重建容器。论坛端将本站回调地址固定为 `https://pool.example.com/api/auth/forum/callback`，禁止用请求参数指定跳转目标。

## 2 · 一个浏览器走完三次跳转

1. 浏览器访问资金池的 `GET /api/auth/forum/start`。本站生成 32 字节随机 `state`，与当前会话绑定，保存 5 分钟。浏览器随后进入论坛的 `/api/integrations/purplepay/authorize?state=...`。
2. 论坛通过自己的登录流程确认身份，登录过程中原样保留 `state`。只从服务端会话获取 UID、昵称和权限，生成新 `nonce` 和 `ticket`，用 302 跳回固定回调地址，查询参数为 `ticket`。
3. 资金池核对签名、双方来源、时间和浏览器会话。通过后在事务内登记 `nonce` 并消费 `state`，更新会话，重定向到 `/`。每次重试都从第一步开始。

## 3 · 论坛端如何签名

格式为 `base64url(UTF8(JSON)).base64url(HMAC-SHA256(secret, 第一段编码字符串))`。两段都无 `=` 填充，签名覆盖第一段原文，不能重新排序或重新编码后再验签。

| 字段          | 类型与要求                                                         |
| ------------- | ------------------------------------------------------------------ |
| `iss` / `aud` | 分别严格等于论坛来源、资金池来源，包含协议                         |
| `sub`         | 只含数字的字符串，取永久 UID，保留原始精度                         |
| `name`        | 展示昵称，去首尾空白后 1–60 字符                                   |
| `state`       | 首次跳转收到的原值，同一浏览器返回                                 |
| `nonce`       | 每张票据重新生成，20–100 位字母、数字、下划线或短横线              |
| `iat` / `exp` | Unix 整数秒，签发时间与签发后 60 秒                                |
| `avatar`      | 可省略，只允许 32 位小写十六进制加 `.png`，从论坛 `/avatars/` 加载 |
| `forum_admin` | 可省略，布尔值 true 只控制管理入口显示。项目权限由资金池独立校验   |

以下 Node.js 示例在论坛后端运行。`user` 由论坛登录会话提供，`state` 来自上一步跳转。路由应把函数返回的 URL 用作重定向目标。

```js
import { createHmac, randomBytes } from "node:crypto";

export function issueTicket(user, state, env = process.env) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) throw new Error("无效 state");
  if (typeof user.uid !== "string" || !/^\d+$/.test(user.uid))
    throw new Error("无效 UID");
  if (!env.PURPLEPAY_SSO_SECRET || env.PURPLEPAY_SSO_SECRET.length < 32)
    throw new Error("请配置共享密钥");
  const iat = Math.floor(Date.now() / 1000);
  const claims = {
    iss: env.PURPLEPAY_FORUM_URL,
    aud: env.PURPLEPAY_PUBLIC_URL,
    sub: user.uid,
    name: user.name,
    state,
    nonce: randomBytes(32).toString("base64url"),
    iat,
    exp: iat + 60,
    forum_admin: user.isAdmin === true,
  };
  if (/^[a-f0-9]{32}\.png$/.test(user.avatar)) claims.avatar = user.avatar;
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", env.PURPLEPAY_SSO_SECRET)
    .update(payload)
    .digest("base64url");
  const target = new URL("/api/auth/forum/callback", env.PURPLEPAY_PUBLIC_URL);
  target.searchParams.set("ticket", payload + "." + signature);
  return target.href;
}
```

## 4 · 权限、日志与验收

- `PURPLEPAY_FORUM_ADMIN_IDS` 仅填写已批准的数字 UID，多个用英文逗号分隔。项目管理员也可以在成员页按 1–18 位数字 UID 或 `forum:UID` 授权，确认时核对 UID。纯数字输入始终指 UID，昵称只用于搜索。旧版尚未认领的昵称授权已停用，升级后请检查审计记录 `admin.pending.review`，核实本人 UID 后重新授权。相同昵称的邮箱账号和论坛账号独立记账。
- 双方同步系统时钟。签发端固定 60 秒。接收端拒绝已过期票据、超前超过 30 秒的签发时间和跨度超过 90 秒的票据。
- 登录响应设置 `Cache-Control: no-store`、`Referrer-Policy: no-referrer`，会话 Cookie 使用 `HttpOnly`、`Secure` 和适合顶层 GET 跳转的 `SameSite=Lax`。反代和分析服务应屏蔽查询串。票据只有签名保护，内容可解码，禁止塞入秘密。
- 从原浏览器完成一次登录，核对昵称和头像。另一个浏览器直接打开回调、重放原票据、篡改签名或等待过期后提交都应失败。普通论坛管理员未获项目授权时应无法操作项目。遇到 401 时按顺序检查来源、时间、Cookie、签名编码和重放状态。
