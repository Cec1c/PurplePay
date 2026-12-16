# 第一次部署 PurplePay

[返回首页](../README.md) · [发验证码](EMAIL-VERIFICATION-GUIDE.md) · [开通收款](PERPAY-GUIDE.md)

先把单站跑起来。已有服务器、域名和 Docker 时，约十分钟可以看到自己的资金池。买域名、等待 DNS 生效和支付平台审核另计。只想试交互可先用首页的[本机静态预览](../README.md#本机开发)。

## 1 · 准备服务器和域名

选一台能访问容器镜像仓库和 npm 的 Linux 云主机，本文用全新 Ubuntu 24.04。轻量单站可从 1 核 1 GB 起步，建议留 2 GB 以上内存给构建，按凭证和备份量预留磁盘。云控制台放行 TCP 80、443，SSH 的 22 端口只允许自己的来源。5189 和 6190 保持关闭。

在域名管理中找到 DNS 解析。为 `example.com` 添加类型 **A**、主机记录 **pool**、值为服务器公网 IPv4 的记录。没有可用 IPv6 时不要添加 AAAA。全文把 `pool.example.com` 换成实际域名。首次部署先用「仅 DNS」。

用云控制台终端登录，或在本机执行 `ssh 用户名@服务器公网IP`。后续命令在服务器执行，需要管理员权限。Docker 用镜像封装运行环境，Compose 按仓库里的配置启动服务。

```sh
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 curl git openssl ca-certificates nano
sudo systemctl enable --now docker
sudo docker compose version
```

下文以有 Docker 权限的账号运行。提示 permission denied 时给 `docker` 命令加 `sudo`。已有 Docker Engine 和 Compose v2 的机器跳过安装。其他系统参照 [Docker 安装说明](https://docs.docker.com/engine/install/)。

## 2 · 取得代码并生成两把密钥

有源码包就解压并进入含 `docker-compose.yml` 的目录。仓库公开后也可运行以下两行。

```sh
git clone https://github.com/Cec1c/PurplePay.git
cd PurplePay
```

首次配置运行以下命令。已有 `.env` 时直接编辑，保留原密钥。

```sh
umask 077
cp -n .env.example .env
chmod 600 .env
openssl rand -hex 32
openssl rand -hex 32
nano .env
```

两次输出各有 64 个十六进制字符。每行只放一个值，等号前后不留空格。按 Ctrl+O、回车保存，再按 Ctrl+X 退出。

| 必填键                     | 填什么                     | 作用                                                  |
| -------------------------- | -------------------------- | ----------------------------------------------------- |
| `PURPLEPAY_MODE`           | `live`                     | Docker 使用正式站模式。本机开发的 demo 只允许回环监听 |
| `PURPLEPAY_PUBLIC_URL`     | `https://pool.example.com` | 浏览器访问的站点根地址，不带路径或尾斜杠              |
| `PURPLEPAY_SESSION_SECRET` | 第一次生成的结果           | 保护会话与请求标识，长期保存                          |
| `PURPLEPAY_ADMIN_KEY`      | 第二次生成的结果           | 通过 `/#admin` 应急登录，放入密码管理器               |

Compose 已指定容器监听地址、端口、数据库和备份目录。首启保留其他默认值。请勿公开 `.env`、完整的 `docker compose config` 输出或后台截图中的密钥。

## 3 · 先验证容器

```sh
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:5189/api/health
```

看到 `healthy` 和 `{"ok":true,"mode":"live","version":"0.1.0"}` 表示服务已启动。应用以 UID 1000 运行，根文件系统只读，SQLite 在持久卷 `purplepay-data` 中。首次启动没有真实捐赠。发信与下单按钮等对应服务配好后才可用。

宿主机上的反代经 Docker 网桥访问服务。默认单网桥可用下面一行查看网关。

```sh
docker inspect "$(docker compose ps -q purplepay)" --format '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}'
```

核对代理连接的实际来源，常规 Linux 网桥通常就是上面输出的地址。把该 IP 填到 `PURPLEPAY_TRUSTED_PROXIES`，再运行 `docker compose up -d --wait`。只信任直连代理，避免把所有人的发信次数算给同一 IP。重建网络后重新核对。

## 4 · 让浏览器通过 HTTPS 访问

确认 `getent hosts pool.example.com` 指向本机，80 和 443 没有其他网站占用。新服务器先运行 `sudo apt-get install -y caddy`。在 `sudo nano /etc/caddy/Caddyfile` 中用以下五行替换默认欢迎页。已有网站时只追加新站点块。

```caddyfile
pool.example.com {
    reverse_proxy 127.0.0.1:5189 {
        flush_interval -1
    }
}
```

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
curl -fsS https://pool.example.com/api/health
```

Caddy 自动申请并续期证书。`flush_interval -1` 让实时账本更新立即送达。已使用 Nginx 的机器采用 [Nginx 模板](../deploy/nginx.conf.example)，换好域名和证书路径，执行 `sudo nginx -t && sudo systemctl reload nginx`。两种反代任选一种。

打开 `https://pool.example.com/#admin`，输入管理密钥，先设置项目名、目标与付款说明。按[邮件指南](EMAIL-VERIFICATION-GUIDE.md)配置发信并预填 `PURPLEPAY_ADMIN_EMAILS` 后，用对应邮箱注册，日常管理就能使用个人账号。公网保持 `PURPLEPAY_BOOTSTRAP_FIRST_ADMIN=false`。已注册的本地账号可执行 `docker compose exec purplepay node scripts/promote-admin.mjs you@example.com` 提权，尾部加 `--enable` 解禁或 `--demote` 降权。降权前先从环境管理员列表移除该地址并重建服务。

## 5 · 热备、升级和排查

应用提供 SQLite 在线备份，校验成功后最多保留 30 个快照。每次升级前和日常定时任务中运行以下命令。

```sh
docker compose exec -T purplepay node scripts/backup.mjs
mkdir -p "$HOME/purplepay-backups"
chmod 700 "$HOME/purplepay-backups"
docker compose cp purplepay:/app/.local/backups/. "$HOME/purplepay-backups/"
```

确认输出 `Verified backup`，把最新的 `.sqlite` 文件和 `.env` 分开加密保存到异地。运行中的主库可能有尚未合并的 WAL，只复制主库文件会漏账。恢复演练请在隔离环境中停止应用后，将经校验的快照放入新卷作为 `live.sqlite`，保证 UID 1000 可读写，配回原收款来源和客户端 ID，核对累计收入减累计支出等于余额。

升级时先完成备份，记录旧版本。更新本地源码到选定版本，保持项目目录名、卷、`.env` 不变。重新运行 `docker compose up -d --build --wait`，检查健康接口、登录和账本。联合部署时使用[对应编排文件](PERPAY-GUIDE.md)，单独保存 PerPay 主密钥与备份。请勿用 `down -v` 升级。

| 现象                | 先检查                                                                     |
| ------------------- | -------------------------------------------------------------------------- |
| 构建被系统终止      | 查看内存和磁盘，增加内存或交换空间后再构建                                 |
| 容器反复重启        | `docker compose logs --tail=50 purplepay`，检查 live、HTTPS 和两把独立密钥 |
| 外网 502 或证书失败 | 先测本机 5189，再查 DNS、80/443 与 `sudo journalctl -u caddy -n 40`        |
| 登录后又回到访客    | 用配置中的 HTTPS 域名访问，检查浏览器 Cookie 和系统时间                    |
| 改了参数没变化      | 保存 `.env` 后执行 `docker compose up -d` 让容器按新配置重建               |
