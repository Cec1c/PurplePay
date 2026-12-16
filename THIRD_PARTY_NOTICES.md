# Third-party notices

## Payments

Thanks to [Mashiro0619/PerPay](https://github.com/Mashiro0619/PerPay) for the payment service and integration examples. `server/perpay.mjs` adapts the Node client example from [05e8d91](https://github.com/Mashiro0619/PerPay/tree/05e8d91790daada2a234ce9701299ed0811599d5) (1.0.0-rc.3). The optional Compose service definitions follow the [1.2.0 deployment template](https://github.com/Mashiro0619/PerPay/blob/v1.2.0/docker-compose.yml). Copyright (c) 2026 Mashiro. [MIT license and notice](third-party/PerPay-LICENSE).

## Runtime and tools

| Project                                                                                                               | Use                           | License                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------- |
| [React and React DOM](https://github.com/facebook/react)                                                              | User interface                | MIT                                                       |
| [Vite](https://vite.dev/) and its React plugin                                                                        | Development and bundling      | MIT                                                       |
| [Matter.js](https://github.com/liabru/matter-js)                                                                      | Receipt crystal physics       | MIT, Liam Brummitt and contributors                       |
| [Express](https://expressjs.com/) and [Multer](https://github.com/expressjs/multer)                                   | HTTP service and file uploads | MIT                                                       |
| [node-qrcode](https://github.com/soldair/node-qrcode)                                                                 | Local QR rendering            | MIT                                                       |
| [ipaddr.js](https://github.com/whitequark/ipaddr.js)                                                                  | IP address normalization      | MIT                                                       |
| [react-markdown](https://github.com/remarkjs/react-markdown) and [remark-gfm](https://github.com/remarkjs/remark-gfm) | Markdown rendering            | MIT                                                       |
| [Lucide](https://lucide.dev/license)                                                                                  | Interface icons               | ISC and MIT for inherited Feather icons                   |
| [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) via Fontsource                                       | Self-hosted variable font     | SIL Open Font License 1.1                                 |
| [Node.js](https://nodejs.org/) and [SQLite](https://sqlite.org/copyright.html)                                        | Server and local database     | Node.js license and bundled notices, SQLite public domain |

Both builds distribute `THIRD_PARTY_LICENSES.txt` with the complete notices for bundled frontend packages, the self-hosted font, and PerPay. Open the project information dialog to read the file on the deployed site. Run `npm run check:licenses` after either build to compare the texts with the installed lockfile versions.

Server-side avatar validation uses [jpeg-js](https://github.com/jpeg-js/jpeg-js) (BSD-3-Clause) and [@lvcabral/libwebp](https://github.com/lvcabral/libwebp.js) (JavaScript port of the WebM-licensed decoder, MIT RIFF parser). Chinese text uses local system fonts.

## Visuals and sound

The one-dimensional surface solver in `shared/fluid.ts` is independently written. Evan Wallace's MIT-licensed `webgl-water` and Pavel Dobryakov's MIT-licensed `WebGL-Fluid-Simulation` informed the implementation choice. See the [research notes](docs/FLUID-RESEARCH.md).

Operators must obtain permission for any custom audio files they host. All screenshots use synthetic demo accounts, ledger entries and receipts.
