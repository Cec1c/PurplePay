# 接入 PerPay，按个人支付宝账单确认到账

[返回首页](../README.md) · [单站部署](QUICKSTART.md) · [PerPay 官方配置图解](https://github.com/Mashiro0619/PerPay/blob/v1.2.0/docs/alipay-setup.md)

先核对配置名。PurplePay 接收 **`PERPAY_URL`、`PERPAY_CLIENT_ID`、`PERPAY_API_SECRET`、`PERPAY_WEBHOOK_KEYS`** 四项。上游给的通知密钥 ID 和通知密钥需要合成最后一项 JSON。请把支付宝应用私钥留在 PerPay。

## 30 秒看懂一分钱

[Mashiro0619/PerPay](https://github.com/Mashiro0619/PerPay) 通过 `alipay.data.bill.accountlog.query` 定时查询收款账号的账务明细，用金额和时间匹配订单，再向 PurplePay 发送签名通知。符合平台条件的个人账号可使用这种静态收款码方案，无需手机挂机或签约当面付。是否能开通账务查询取决于支付宝审核和账号资质。

同一张收款码没有每笔业务订单号。例如支持者选择 ¥50.00，系统可能分配 ¥50.01，同时下单者可能看到别的尾差。**实际显示多少就付多少，尾差全部入池。** 付款前的 3 秒提示就是为了减少凑整错付。静态码按流水匹配有误配风险，遇到迟付、错付或重复支付要核对原始凭证。

## 1 · 准备三件套

1. 与收款账户一致的支付宝收款码或经营码图片。先确认收款人和用途符合平台规则。
2. 在[支付宝开放平台](https://open.alipay.com/)登录对应账户，创建「网页/移动应用 → 网页应用」，按要求填写并**提交上线**，记下 App ID。
3. 在「产品绑定 / 接口权限」确认[账务明细查询](https://opendocs.alipay.com/open/02awe0)已开通，接口名为 `alipay.data.bill.accountlog.query`。等待应用上线和权限生效后再做连接测试。

## 2 · 用一个 Compose 项目启动两站

先完成[快速部署](QUICKSTART.md)的单站验活，保留原目录和项目名。本文用 `pool.example.com` 做资金池，`pay.example.com` 做 PerPay。给第二个域名也添加指向服务器的 A 记录。

将以下内容追加到宿主机的 Caddyfile。保留原网站的配置，换成你的真实域名。

```caddyfile
pay.example.com {
    reverse_proxy 127.0.0.1:6190
}
```

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
docker inspect "$(docker compose ps -q purplepay)" --format '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}'
```

在 `.env` 里核对 `PURPLEPAY_TRUSTED_PROXIES` 已填宿主机反代的实际来源 IP。模板假定两站共用同一个宿主机反代和 Docker 网桥。取消 `PERPAY_URL` 行前面的 `#`，改为 `https://pay.example.com`。其余三项先保留注释。从这里开始都使用联合编排文件。

```sh
docker compose -f docker-compose.perpay.yml config --quiet
docker compose -f docker-compose.perpay.yml up -d --build
docker compose -f docker-compose.perpay.yml ps
curl -fsS http://127.0.0.1:6190/healthz
docker compose -f docker-compose.perpay.yml logs --tail=100 perpay
```

[联合模板](../docker-compose.perpay.yml) 固定上游镜像 1.2.0。PurplePay 与 PerPay 在同一个默认网络内，各自只映射宿主机回环端口。下单和回调都通过正式 HTTPS 来源，两个域名应能从容器内正确解析和访问。首次未填客户端 ID 时，模板暂不把收款来源传给 PurplePay，避免提前绑定空凭据。

打开 `https://pay.example.com/admin/`，从最新一条 `administrator_setup_required` 日志私下复制 `setup_token`，设置独立高强度密码并登录。重启后使用最新口令。**不要分享包含口令的日志。** 初始化完成后，隔离网络的 `perpay-backup` 才会开始备份，首个快照通过校验后才变为 healthy。此时运行以下命令确认三项健康。

```sh
docker compose -f docker-compose.perpay.yml up -d --wait
docker compose -f docker-compose.perpay.yml exec -T perpay-backup node dist/backup/runner.js probe
```

## 3 · 后台四步配通支付宝

| 步骤 | 在哪里操作                                                                                                       | 怎么确认                                                               |
| ---- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1    | PerPay 的支付宝收款账号页面新建账号                                                                              | 名称便于自己识别，收款主体与二维码一致                                 |
| 2    | 从支付宝已上线的网页应用复制 App ID 到 PerPay                                                                    | 逐位核对，避免把用户 UID 当作 App ID                                   |
| 3    | PerPay「应用密钥与验签」生成密钥对，查看并复制**应用公钥**，去支付宝应用的接口加签配置，选择公钥模式，上传后保存 | 应用私钥留在 PerPay。已有其他业务使用此应用时，先确认换钥影响          |
| 4    | 复制支付宝生成的**支付宝公钥**填回 PerPay，上传收款码，保存并点击「测试连接」                                    | 查账成功且验签通过。失败就核对两把公钥的方向、应用状态、主体和接口权限 |

在「业务网站」新建一个网站，绑定该收款账号。可在「接入与设置 → 接口接入」发起测试收款，按允许的金额选小额测试，例如实际显示 ¥0.01 或 ¥1.01 时就精确支付该数。**这是实际转账，不能自动退款，上游测试订单也不会通知 PurplePay。** 仅由获授权的站长操作，核对订单详情和实收金额。

## 4 · 把业务网站接到资金池

在 PerPay「接入与设置 → 基本信息」填回调通知域名和付款回跳域名，两项都填资金池来源 `https://pool.example.com`，打开「启用回调通知」。来源字段只填协议与域名。PurplePay 下单时会附上完整通知地址 `https://pool.example.com/webhooks/perpay`，返回地址带订单号。

进入「接口接入」，选**原生 API**，复制客户端 ID，分别生成 API 签名密钥和回调通知密钥。将 `.env` 的四行修改为下列格式。尖括号和文字全部替换为上游的实际值，保留 JSON 内双引号及外层单引号。

```dotenv
PERPAY_URL=https://pay.example.com
PERPAY_CLIENT_ID=<业务网站的客户端ID>
PERPAY_API_SECRET=<API签名密钥>
PERPAY_WEBHOOK_KEYS='{"<通知密钥UUID>":"<通知密钥>"}'
```

两种密钥各为 32 字节、43 位无填充 base64url。通知密钥 ID 为小写 UUID。不要用自己生成的十六进制字符串代替。正式库首次启用时会绑定收款来源与客户端 ID，切换网站前须先做数据迁移计划。

```sh
docker compose -f docker-compose.perpay.yml config --quiet
docker compose -f docker-compose.perpay.yml up -d --wait
curl -fsS https://pool.example.com/api/health
```

由获授权的站长从资金池首页创建小额订单，阅读说明，按屏幕完整金额支付。确认 PerPay 显示收款确认、通知已送达，PurplePay 的余额与账本增加相同金额且只出现一次。健康接口只证明站点在运行。

## 排坑与备份

- **换收款码**。先暂停新单，处理未完成订单。核对新码所属账号，更新图片并测试连接，再用新订单试收。
- **钱到了但没涨水位**。核对系统时间、付款尾差和回调结果。保持两台服务时间同步，反代完整透传 `X-PerPay-Webhook-*` 请求头和原始请求正文。核对通知 ID 与密钥配对，轮换时保留仍有在途请求的旧键。API 时间戳用秒，通知时间戳用毫秒。
- **疑似款项**。在「款项匹配」比对实际流水、付款凭证、金额、时间和订单号。确认归属后再关联待付订单、手动绑定成员或记匿名捐赠。存疑先保留待核对，误忽略可恢复。涉及争议或退款时单独核账。
- **备份**。定期执行 PurplePay 热备，联合部署命令加 `-f docker-compose.perpay.yml`。PerPay 有独立数据、备份和密钥卷。根据[上游维护文档](https://github.com/Mashiro0619/PerPay/blob/v1.2.0/docs/maintenance.md)将快照和原主密钥分开加密异地保存。本模板的应用和备份服务名分别为 `perpay`、`perpay-backup`。使用上游独立维护工具前核对版本和卷名。

## 进阶参考

[PerPay 原生 API 快速接入](https://github.com/Mashiro0619/PerPay/blob/v1.2.0/docs/integration-quickstart.md) · [本项目验签与对账细节](INTEGRATION.md) · L 站实战参考帖 <https://linux.do/t/topic/2890561>

该帖位于社区登录可见区域。本文依据 PerPay 公开文档和本项目代码独立整理。需要逐屏图解时可正常登录查看原帖，或由维护者补充有使用权限的脱敏截图。

- 可选截图 1 · 应用上线状态和账务明细查询入口，遮盖应用 ID 与主体信息。
- 可选截图 2 · 公钥交换入口和连接测试结果，隐藏密钥、收款码及所有账号信息。
