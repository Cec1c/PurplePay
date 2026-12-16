import { configuration } from "./config.mjs";
import { Store } from "./store.mjs";
import { createApp } from "./app.mjs";
import { reconciler } from "./reconcile.mjs";
import { PerPayClient } from "./perpay.mjs";
const config = configuration();
// Reject bad credentials before even opening a new database.
const provider =
  !config.demo && config.perpay ? new PerPayClient(config.perpay) : null;
const store = new Store(config.database, config.mode, config.anonPrefix);
if (provider)
  store.transaction(() => {
    const binding = {
      origin: config.perpay.url,
      clientId: config.perpay.clientId,
    };
    const previous = store.getMeta("provider-binding");
    if (previous && JSON.stringify(previous) !== JSON.stringify(binding))
      throw new Error(
        "This database is bound to a different PerPay origin/client ID. Migrate explicitly before changing it.",
      );
    if (!previous) store.setMeta("provider-binding", binding);
  });
const runtime = createApp(config, store, { provider });
const worker = reconciler(config, store, runtime.broadcast, provider);
const server = runtime.app.listen(config.port, config.host, () =>
  console.log(
    `PurplePay ${config.mode}: http://${config.host}:${config.port} · preview ${config.publicUrl}`,
  ),
);
server.requestTimeout = 30000;
server.headersTimeout = 15000;
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    worker.stop();
    runtime.close();
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
