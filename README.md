<div align="center">

<img src="public/favicon.svg" width="62" alt="PurplePay" />

# PurplePay · 共鸣之池

**把项目的可用余额装进一只会起波纹的玻璃杯。**

简体中文 · [English](README.en.md)

[![GitHub Stars](https://img.shields.io/github/stars/Cec1c/PurplePay?style=flat-square&color=d7a841)](https://github.com/Cec1c/PurplePay/stargazers)
[![MIT](https://img.shields.io/badge/license-MIT-7951b5?style=flat-square)](LICENSE)
[![Node 24](https://img.shields.io/badge/Node.js-24-45895b?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-147dc1?style=flat-square&logo=docker&logoColor=white)](docs/QUICKSTART.md)

[![打开在线互动演示](https://img.shields.io/badge/▶_打开在线交互_Demo-7852b1?style=for-the-badge)](https://cec1c.github.io/PurplePay/)

[快速部署](docs/QUICKSTART.md) · [邮箱注册](docs/EMAIL-VERIFICATION-GUIDE.md) · [开通收款](docs/PERPAY-GUIDE.md) · [论坛登录](docs/FORUM-SSO-INTEGRATION.md)

</div>

![深色主题下的资金池、支出结晶和透明账本](docs/screenshots/01-hero-dark.png)

<p align="center"><img src="docs/screenshots/fluid-demo.gif" width="460" alt="晃动玻璃咖啡杯，拿铁溅出杯沿，化作月光水雾后从杯顶回流" /></p>

PurplePay 是面向单个开源项目、兴趣小组或社区的自托管共建页。收到支持，水位上升。登记支出，水位下降，杯底多一颗可以点开的凭证结晶。访客能看到钱从哪里来、用在了哪里。

> [!NOTE]
> [在线演示](https://cec1c.github.io/PurplePay/)地址在维护者首次发布 GitHub Pages 后生效。演示使用虚构数据，验证码在页内显示，扫码只会打开演示链接。请用测试邮箱、独立测试密码和合成图片。数据留在当前浏览器，可随时重置。

## 先试试这几件事

- **摇一摇杯子**。拖动杯子或按方向键，杯底的结晶会随之滚动。Matter.js 负责结晶的运动，Endoh 2D SPH 实时模拟水波。溅出杯沿的水滴在杯底化作月光水雾，再从上方落回杯中。可选 5 种项目容器、4 种个人造型和 5 套液体皮肤。
- **调一调水感**。打开「流体体验面板」，试试 80%、100% 和 120% 三档流速。管理员可在后台设置默认流速（15%–150%，初始为 100%）、粒子精细度、粘稠度和落水高度。
- **留下一笔支持**。看完 3 秒付款说明，点「模拟扫码到账」。打开累计排名查看记名支持，匿名支持逐笔展示。服务端以整数分记账，通过 SSE 推送变化。
- **核对一笔支出**。点杯底结晶或账本的「支出凭证」。自托管站的凭证摘要公开，原件仅限登录成员查看。
- **体验管理员视角**。点「一键切演示管理员」，查看收支趋势、登记支出、编辑付款说明或管理成员。自托管可选 Resend HTTPS 邮件、论坛单点登录和 PerPay 自动对账。

![浅色主题的深烘拿铁咖啡杯](docs/screenshots/02-hero-light.png)

|                                   示例收款码与模拟到账                                    |                                    邮箱注册与页内验证码                                     |
| :---------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------: |
| [![模拟支付](docs/screenshots/03-demo-payment.png)](docs/screenshots/03-demo-payment.png) | [![模拟收件箱](docs/screenshots/04-auth-profile.png)](docs/screenshots/04-auth-profile.png) |

![桌面收支看板与手机端成员管理](docs/screenshots/05-admin-dashboard.png)

## 三步启动 Docker Compose

准备好 Docker Compose 和一个指向服务器的域名。首次接触服务器可从[快速部署指南](docs/QUICKSTART.md)开始。

1. **取得源码**。已有源码包就进入解压目录。仓库公开后也可执行下列命令。

   ```sh
   git clone https://github.com/Cec1c/PurplePay.git
   cd PurplePay
   cp .env.example .env
   ```

2. **填四项**。已有源码包也先复制 `.env.example` 为 `.env`。改 `PURPLEPAY_MODE=live` 和 `PURPLEPAY_PUBLIC_URL=https://pool.example.com`，换成自己的域名。执行两次 `openssl rand -hex 32`，把两行随机结果分别填到 `PURPLEPAY_SESSION_SECRET` 和 `PURPLEPAY_ADMIN_KEY`。
3. **启动并验活**。首次构建完成后，确认返回 `"ok":true`。

   ```sh
   docker compose up -d --build --wait
   curl -fsS http://127.0.0.1:5189/api/health
   ```

> [!IMPORTANT]
> 容器端口只绑定本机。按[快速部署](docs/QUICKSTART.md)配置 HTTPS 和反代来源，再通过 `/#admin` 使用管理密钥。发信和收款分别按需启用。请保管好 `.env`，定期把备份移到另一台机器。

## 工作原理与架构

![PurplePay Architecture](docs/architecture/purplepay-architecture.png)

<details>
<summary>查看完整技术架构图（前后端 / 鉴权 / SQLite WAL / PerPay 回调细节）</summary>

![PurplePay Technical Architecture](docs/architecture/purplepay-architecture-technical.png)

</details>

## 文档导航

| 想做什么                           | 从这里开始                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| 第一次部署、配置 HTTPS、备份或升级 | [快速开始](docs/QUICKSTART.md) · [环境变量](.env.example)                       |
| 不开放邮件端口也能发验证码         | [Resend 与自定义转发](docs/EMAIL-VERIFICATION-GUIDE.md)                         |
| 对接个人支付宝、处理疑似款项       | [PerPay 指南](docs/PERPAY-GUIDE.md) · [联合部署](docker-compose.perpay.yml)     |
| 复用社区账号与头像                 | [论坛 SSO 协议](docs/FORUM-SSO-INTEGRATION.md)                                  |
| 理解订单、验签与账本边界           | [接入细节](docs/INTEGRATION.md) · [设计](docs/DESIGN.md)                        |
| 添加容器或研究水波                 | [扩展指南](docs/EXTENDING.md) · [流体研究](docs/FLUID-RESEARCH.md)              |
| 运行检查与发布演示                 | [CI](.github/workflows/check.yml) · [Pages](.github/workflows/deploy-pages.yml) |

### 本机开发

使用 Node.js 24.15+ 的 24.x 版本。在全新目录执行 `npm ci`。想体验纯静态版，运行以下命令，再打开 <http://127.0.0.1:4173/PurplePay/>。

```sh
npm run build:pages
npx vite preview --base /PurplePay/
```

要开发服务端，在另一份干净目录复制 `.env.example` 为 `.env`，保留 `demo`，设 `MAIL_PROVIDER=console` 后运行 `npm ci` 和 `npm run dev`，打开 <http://127.0.0.1:5188>。生产构建用 `npm run build`，两种构建都会覆盖 `dist/`。Pages 发布前在仓库 **Settings → Pages** 选择 **GitHub Actions**。

[MIT 许可](LICENSE) · 感谢 [Mashiro0619/PerPay](https://github.com/Mashiro0619/PerPay)、React、Vite、Matter.js、Express 和[其他开源贡献者](THIRD_PARTY_NOTICES.md)。
