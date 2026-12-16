# 用 Resend 发出第一封验证码

[返回首页](../README.md) · [先部署单站](QUICKSTART.md)

许多国内云主机为防垃圾邮件限制出站 25 端口，部分网络也限制 465、587。PurplePay 默认通过 **HTTPS 443** 调用 Resend，无需搭建 SMTP 邮局、开放邮件端口或提供邮箱密码。

[Resend 免费套餐](https://resend.com/pricing)列出每天 100 封、每月 3,000 封。PurplePay 默认在本地数据库按**最近 24 小时 90 次、最近 30 天 2,500 次**硬性停发，失败尝试也占额度。每小时另有全站 30 次限制。达到上限后返回 429，等待窗口释放即可。

> [!IMPORTANT]
> 保持免费套餐并关闭付费超额用量，才能避免额外费用。多个站点共用账号、其他应用发信、改高上限或重建数据库都会影响总量。请同时核对 Resend 的 Usage 和 Billing。单站限额只能控制本库发出的请求。

## 1 · 添加发信子域

1. 在 [Resend](https://resend.com/) 注册并完成邮箱验证。进入 **Domains → Add Domain**。
2. 如果主域名是 `example.com`，填 `mail.example.com`，也就是 `mail.你的域名.com`。它专用于系统通知，不会改写主域已有的企业邮箱收信记录。
3. 选择区域并保存，保留验证页面。只需启用发信，记录名称、内容和优先级以这页给出的值为准。

## 2 · 把验证记录抄到 DNS

DNS 是域名的公开配置表。到管理 **example.com** 的服务商添加下表记录。若不确定在哪填，先看域名的 NS 指向哪家服务商。下面示例假设在主域的区域中操作，面板会自动补上 `.example.com`。

> [!WARNING]
> **Cloudflare 务必关闭小黄云，能选代理的记录请选择「仅 DNS / DNS Only」。** TXT、MX 通常没有代理开关，直接保存即可。

| 面板          | 入口与名称栏                                       | 值栏                              | 其他选项                    |
| ------------- | -------------------------------------------------- | --------------------------------- | --------------------------- |
| Cloudflare    | DNS → Records → Add record → Name                  | TXT 用 Content，MX 用 Mail server | TTL 选 Auto，MX 填 Priority |
| 阿里云 DNS    | 云解析 DNS → 域名 → 解析设置 → 添加记录 → 主机记录 | 记录值                            | 默认线路，MX 优先级照抄     |
| 腾讯云 DNSPod | DNS 解析 → 我的解析 → 添加记录 → 主机记录          | 记录值                            | 默认线路，MX 优先级照抄     |

| 用途           | 类型 | 相对主机记录示例         | 记录值                                             |
| -------------- | ---- | ------------------------ | -------------------------------------------------- |
| DKIM 验签      | TXT  | `resend._domainkey.mail` | 复制完整公钥，长文本保持一条                       |
| 退信路由       | MX   | `send.mail`              | 复制 Resend 给出的区域邮件服务器，优先级通常为 10  |
| SPF 发信授权   | TXT  | `send.mail`              | 复制从 `v=spf1` 开始的整段内容                     |
| DMARC 初期观察 | TXT  | `_dmarc.mail`            | 可选 `v=DMARC1; p=none;`，已有策略先咨询域名管理员 |

如果服务商要求完整域名，填 `send.mail.example.com` 等完整名称。保存后检查末尾有没有重复的主域名。同一个主机记录只保留一条 SPF 策略，避免覆盖已有服务。返回 Resend 点击验证，通常几分钟变为 **Verified**。缓存更新慢时按 TTL 等待。可用 `nslookup -type=TXT resend._domainkey.mail.example.com` 与 `nslookup -type=MX send.mail.example.com` 对照。

## 3 · 只给发信权限

进入 **API Keys → Create API Key**，名称填站点用途，权限选 **Sending access**，域名限制为刚验证的子域。创建后立刻保存一次性显示的密钥。打开服务器的 `.env`，编辑已有行，避免同名配置重复。

```dotenv
PURPLEPAY_AUTH_MODE=local
PURPLEPAY_ALLOW_REGISTRATION=true
PURPLEPAY_ADMIN_EMAILS=owner@example.com
PURPLEPAY_BOOTSTRAP_FIRST_ADMIN=false
MAIL_PROVIDER=resend
RESEND_API_KEY=替换为刚创建的发信密钥
MAIL_FROM="PurplePay <noreply@mail.example.com>"
MAIL_DAILY_LIMIT=90
MAIL_MONTHLY_LIMIT=2500
```

把 `owner@example.com` 换成你控制的收信邮箱，发件地址换成已验证子域下的地址。已有论坛且保留邮箱登录时使用 `both`。单站执行 `docker compose up -d --wait`，联合部署使用 `docker compose -f docker-compose.perpay.yml up -d`。

## 4 · 自己注册一次

打开 HTTPS 首页，点击「登录 / 注册 → 邮箱注册」，填写管理员邮箱和昵称，发送验证码。在同一浏览器和网络下输入最新的 6 位码及独立密码，10 分钟内完成注册。打开个人资料上传小于等于 512 KiB 的 PNG、JPEG 或 WebP 头像，单边最多 4096 像素，总计最多 1600 万像素。WebP 仅支持静态 VP8 和 VP8L，上传前请将扩展格式或动画转为 PNG。修改密码后当前浏览器自动换用新会话，其他设备须重新登录。退出后可试一次找回密码。找回请求统一返回受理结果，后台仅向已注册账号发信。受理不代表已投递，服务商接受后验证码才生效。

| 现象                 | 调整方法                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 按钮提示未就绪       | 核对发信密钥、发件人、认证模式，重建容器后重试                                                                                     |
| 服务商日志 403       | 核对域名是否 Verified、发件人子域和密钥的授权范围                                                                                  |
| 429 或短时间无法重发 | 按提示倒计时等待，同邮箱和同 IP 每分钟各限一次。全站用户一起受限时核对可信反代 IP                                                  |
| 一直收不到           | 查 Resend 的投递记录、退信和垃圾箱。没有投递记录时检查服务器能否通过 HTTPS 访问 `api.resend.com`                                   |
| 验证失败             | 只用最新邮件，勿切换网络。同一用途下重新申请会使该邮箱在所有网络的旧挑战失效，即使新邮件投递失败也不会恢复旧码。注册和找回分开计算 |
| 进入垃圾箱           | 查邮件原文的 SPF、DKIM、DMARC 结果，逐项对照 DNS 和发信子域                                                                        |

## 没有自己的发信域名时

**本机内测**可设 `PURPLEPAY_MODE=demo`、`PURPLEPAY_HOST=127.0.0.1` 和 `MAIL_PROVIDER=console`，在源码目录运行 `npm ci` 和 `npm run dev`。打开 <http://127.0.0.1:5188>，在本机终端看验证码。日志包含验证码，仅限本机测试。live 配置 console 会拒绝启动，请改用 resend、webhook 或 smtp。

**已有 HTTPS 转发服务**时，选择 `MAIL_PROVIDER=webhook`，填写 `MAIL_WEBHOOK_URL=https://worker.example.com/verify` 和独立的 `MAIL_WEBHOOK_TOKEN`。用 `openssl rand -hex 32` 生成令牌。中转服务仍需能投递邮件的账号或已验证发件人。

PurplePay 发送 JSON POST，带 `Authorization: Bearer <令牌>` 和 `Idempotency-Key`。正文含 `to`、`subject`、`text`、`code`、`purpose`、`challengeId`、`expiresIn` 和 `publicUrl`。中转应在 12 秒内完成，投递接口接受后才返回 2xx，不记录令牌、验证码或邮件正文。

下面是 15 行 Cloudflare Worker 示例。将 `MAIL_WEBHOOK_TOKEN`、`RESEND_API_KEY`、`MAIL_FROM` 配置为 Worker 的密钥变量。只把转发令牌和地址放在 PurplePay 侧。已有其他邮件接口可替换其中的转发请求。

<!-- prettier-ignore -->
```js
export default {
  async fetch(request, env) {
    const token = env.MAIL_WEBHOOK_TOKEN
    if (request.method !== "POST" || !token) return new Response(null, { status: 403 })
    if (request.headers.get("Authorization") !== "Bearer " + token) return new Response(null, { status: 401 })
    const { to, subject, text, challengeId, purpose } = await request.json()
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.RESEND_API_KEY,
        "Idempotency-Key": purpose + "-" + challengeId },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text })
    })
    return new Response(null, { status: result.ok ? 204 : 502 })
  }
}
```
