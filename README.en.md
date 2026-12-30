# PurplePay · Resonance Pool

[简体中文](README.md) · English

[![Stars](https://img.shields.io/github/stars/Cec1c/PurplePay?color=d7a841)](https://github.com/Cec1c/PurplePay/stargazers)
[![MIT](https://img.shields.io/badge/license-MIT-8051af)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24-438056)](https://nodejs.org/)
[![Try the interactive demo](https://img.shields.io/badge/▶_Interactive_demo-7852b1?style=for-the-badge)](https://cec1c.github.io/PurplePay/)

A self-hosted funding page for one community or project. The water level follows the available balance. Each expense leaves a crystal you can open to inspect its receipt.

![Dark theme, liquid balance and ledger](docs/screenshots/01-hero-dark.png)

<p align="center"><img src="docs/screenshots/fluid-demo.gif" width="460" alt="A latte splashes over the rim of a rocking glass mug, turns to moonlit mist and pours back in from above" /></p>

> [!NOTE]
> The demo link becomes available after the first Pages deployment. The demo runs locally in your browser. Use fictional details and a disposable password. Verification codes appear on screen. No money changes hands. Reset clears the demo data.

- Drag the vessel or use the arrow keys to set the crystals rolling. Matter.js handles the crystals while Endoh 2D SPH simulates the liquid in real time. Droplets splash over the rim, turn to moonlit mist at the base and pour back in from above. Choose from five project vessels, four personal shapes and five liquid skins, including [dark roast latte](docs/screenshots/02-hero-light.png).
- Try the 80%, 100% and 120% speed presets in the demo’s fluid panel. In the admin dashboard, set the default speed (15%–150%, initially 100%), particle count, viscosity and pour height.
- [Register](docs/screenshots/04-auth-profile.png), upload an avatar, then try a [simulated contribution](docs/screenshots/03-demo-payment.png). After the three-second notice, confirm the simulated payment to watch the balance rise.
- Switch to the [admin dashboard](docs/screenshots/05-admin-dashboard.png) to review unmatched credits, publish expenses and manage members.

## Architecture

![PurplePay Architecture](docs/architecture/purplepay-architecture.png)

<details>
<summary>View detailed technical architecture diagram</summary>

![PurplePay Technical Architecture](docs/architecture/purplepay-architecture-technical.png)

</details>

## Start with Docker Compose

1. Open the extracted source directory and run `cp .env.example .env`.
2. Set `PURPLEPAY_MODE=live` and `PURPLEPAY_PUBLIC_URL=https://pool.example.com` using your domain. Run `openssl rand -hex 32` twice. Use separate results for `PURPLEPAY_SESSION_SECRET` and `PURPLEPAY_ADMIN_KEY`.
3. Run `docker compose up -d --build --wait` and check `curl -fsS http://127.0.0.1:5189/api/health`.

Expose the loopback port through [Caddy](deploy/Caddyfile.example) or [Nginx](deploy/nginx.conf.example). Set `PURPLEPAY_TRUSTED_PROXIES` to the verified proxy address. Visit `/#admin` over HTTPS to administer the site. Back up with `docker compose exec purplepay node scripts/backup.mjs` and copy the snapshots off the host.

## Run locally

Use Node.js 24.15+ on the 24.x line. Run `npm ci`, `npm run build:pages` and `npx vite preview --base /PurplePay/`. Open <http://127.0.0.1:4173/PurplePay/>. For server development use `npm run dev` with a separate demo configuration and `MAIL_PROVIDER=console` on loopback. Use `npm run build` for server deployment.

The server stores integer cents in SQLite, broadcasts changes via SSE and verifies signed payment notifications. Local email accounts and optional forum identities stay separate. Guests can read expense summaries. Access to self-hosted receipt files requires login.

[Setup and upgrades](docs/QUICKSTART.md) · [Resend over HTTPS](docs/EMAIL-VERIFICATION-GUIDE.md) · [PerPay payments](docs/PERPAY-GUIDE.md) · [Forum SSO](docs/FORUM-SSO-INTEGRATION.md) · [Design](docs/DESIGN.md) · [Extensions](docs/EXTENDING.md) · [MIT](LICENSE) · [Credits](THIRD_PARTY_NOTICES.md)
