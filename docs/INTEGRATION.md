# 支付与论坛接入

## PerPay

依据上游 `05e8d91790daada2a234ce9701299ed0811599d5`、1.0.0-rc.3 的源码与文档实现。主要依据：`USAGE.md`、`openapi.yaml`、`examples/node-client/perpay.mjs`、`src/http/app.ts`。

PerPay 是收款码 + 支付宝账务查询系统。它按金额与时间匹配流水，并发送签名通知；不提供支付宝官方逐单商户支付证明。付款人必须按界面显示的实际金额支付，识别尾差全额入池。错付、迟付、重复付款需在 PerPay 核对。

1. 在 PerPay 配置支付宝收款码、已上线应用的 App ID、应用私钥及支付宝公钥，确认账务查询可用。这些支付宝凭据仅放在 PerPay。
2. 新建 PurplePay 业务网站，指定收款账号，生成 API 密钥与通知密钥。记录客户端 ID、通知 key-id 和对应 base64url 密钥。
3. 在该网站设置 `notification_origin` 和 `return_origin` 为未来众筹网站的 HTTPS 来源。
4. PurplePay 配置 `.env`，见 `.env.example`。设置 `PURPLEPAY_MODE=live`、独立的 `PURPLEPAY_DB`、`PURPLEPAY_PUBLIC_URL`、会话密钥、管理密钥、PerPay 来源、客户端 ID、API 密钥与 `PERPAY_WEBHOOK_KEYS`。
5. 创建订单时，服务端自动使用通知 URL `https://pay.example.com/webhooks/perpay` 和返回 URL `https://pay.example.com/?order=<订单号>`。客户端只收到本人的订单、二维码和收银台能力链接。

协议实现：

- 签名 API `POST /api/v1/orders`、`GET /api/v1/orders/:id`；请求时间戳使用秒。
- 创建前持久化原始请求及幂等键，失败重试同一订单；不会因网络失败另建业务单号。
- 通过订单收银台 token 获取 `GET /api/public/v1/checkouts/:token`，检查订单与金额后在本地生成同一收款码；不代理上游 SVG。
- 原始 JSON 字节验签；回调时间戳使用毫秒。按 key-id 选择密钥，可同时配置轮换前后的密钥。
- 核对币种、商户单号、上游订单 ID、请求金额、固定应付金额、实际到账金额与状态。事件去重与资金写入在同一 SQLite 事务内，提交后才返回四字段 ACK。
- 按 `order_version` 忽略旧通知，同版本冲突拒绝。争议与遗留退款通知撤回对应可用金额，恢复确认可以重新计入；历史流水始终保留。部分退款的遗留状态暂按全额挂起待核对。
- 后台每 10 秒调度：最近 24 小时、最多 100 单，活跃未付款单每 15 秒、过期单每 2 分钟、已确认单每 5 分钟查一次；每轮最多 8 次请求。用于关闭页面后补回丢失通知。通知对历史订单持续有效，超出自动查单窗口需查原单或重发通知。

PerPay 新版“管理员退款标记”不通过业务 API / webhook 同步。外部退款必须另行核账；首版没有自动退款或资金出账 API。取用是附带凭证的项目支出登记。

## 可选论坛 SSO

配置 `PURPLEPAY_AUTH_MODE=forum` 或 `both`，并设置 `PURPLEPAY_FORUM_URL=https://forum.example.com`、双方共享的 `PURPLEPAY_SSO_SECRET` 与可选 `PURPLEPAY_FORUM_ADMIN_IDS`。论坛应限制回调地址为本站 `/api/auth/forum/callback`，隐藏访问日志中的查询参数。

本站 `/api/auth/forum/start` 生成浏览器绑定的 state，跳转到论坛 `/api/integrations/purplepay/authorize?state=...`。论坛登录后签发 60 秒有效的 `ticket=payload.signature`。payload 为 UTF-8 JSON 的 base64url 编码，signature 为对编码后 payload 的 HMAC-SHA256 结果的 base64url 编码。字段包括 `iss`（论坛 origin）、`aud`（本站 origin）、`sub`（数字字符串 UID）、`name`、`state`、一次性 `nonce`（20–100 位字母数字、下划线或短横线）、Unix 秒 `iat` 和 `exp`。

可选 `avatar` 只接收 32 位小写十六进制加 `.png`，从论坛 `/avatars/` 读取。`forum_admin` 为布尔 true 时显示管理入口。支付后台单独校验项目授权。票据无需邮箱或密码。论坛与本地身份按不同 ID 归属，登录不会合并同名账号。

## 扫码前付款说明

项目设置增加 `paymentNoticeTitle`（1–60 字）与 `paymentNoticeBody`（1–2000 字），默认值见 `shared/paymentNotice.ts`。管理员经原项目 PATCH 接口保存，保留 revision 冲突、CSRF 与来源校验；后台支持即时预览和未保存草稿提示。

点击支持按钮先展示说明，固定三秒后才能确认创建订单；取消不创建订单。恢复待付款订单时也先显示说明，确认前不渲染二维码或外部收银台链接。倒计时是前端阅读步骤，支付确认仍只能来自验签回调或服务端签名查单。实际金额和尾差全额计入支持记录。

## 本地运行与存储

- Node.js 24.15+（24.x），一个 Express 进程；React/Vite 静态资源由同一进程托管。
- SQLite WAL + FULL 同步事务；所有金额为整数分。演示与真实数据库绑定模式，禁止混用；真实数据库还绑定 PerPay 来源与客户端 ID。
- 只信任明确配置的代理 IP/CIDR，默认使用直连来源。IPv4 标准化，IPv6 按 /64 汇总；仅保存 IP 摘要。
- 下单默认 5 次/分钟、20 次/小时/IP；12 次/小时/会话，最多 3 笔 10 分钟内待付款单。订单与取用具备幂等键，限流计数可跨重启保留。浏览器无法取得远端 MAC。
- 捐赠排序提供 `GET /api/ledger?sort=latest|cumulative&page=1`。累计按下单时固定的 `donor_id` 汇总当前已确认金额；争议撤回后同步退出累计，项目支出不减少个人累计。账户昵称相同不合并，匿名订单始终独立。
- 每笔新匿名订单生成独立支持者编号；后续登录只转移订单查看权限，不改变捐赠归属。旧库自动增加 `donor_id`，已有匿名名字保持独立；历史金额和流水不改写。预置演示流水的实名角色按演示名归组，此规则不用于真实订单。
- 取用仅管理员操作，PNG/JPG/PDF 最大 5 MB，校验文件头；原始凭证存 SQLite BLOB，登录用户访问。网页中的 SVG 示例凭证由系统内置，上传不允许 SVG。
- 取用摘要与结晶对所有访客可见，点击结晶按凭证 ID 打开对应支出；原始附件的服务端登录检查保持不变。支出登记不调用任何支付宝转账接口。
- 定期备份数据库（使用 SQLite backup API 或停机后复制；不要只复制活动 WAL 数据库主文件）。同时备份环境配置与会话密钥，恢复后核对 `raised - withdrawn = balance`。
