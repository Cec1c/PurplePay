// Recover missed notifications even when the donor closes the browser.
import { PerPayClient, orderSnapshot, providerFailure } from "./perpay.mjs";
export function reconciler(config, store, broadcast, clientOverride) {
  if (config.demo || !config.perpay) return { stop() {}, tick: async () => {} };
  const client = clientOverride || new PerPayClient(config.perpay);
  let stopped = false,
    running = false;
  const attempts = new Map();
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      // Recent orders continue reconciling through expiry; callbacks remain authoritative indefinitely.
      const rows = store.db
        .prepare(
          "SELECT id FROM orders WHERE created>? ORDER BY created DESC LIMIT 100",
        )
        .all(Date.now() - 86400000);
      let budget = 8;
      for (const { id } of rows) {
        if (stopped || budget <= 0) break;
        const order = store.order(id),
          last = attempts.get(id) || 0;
        const period =
          order.credited > 0
            ? 300000
            : order.created + 900000 > Date.now()
              ? 15000
              : 120000;
        if (Date.now() - last < period) continue;
        attempts.set(id, Date.now());
        budget--;
        try {
          const response = order.provider_id
            ? await client.getOrder(order.provider_id)
            : await client.createOrder(order.request);
          if (store.apply(orderSnapshot(response, client.origin))) broadcast();
        } catch (error) {
          /* Original request remains durable; retry next period with the same idempotency key. */
          const safe = providerFailure(error);
          console.error(
            "[purplepay] reconcile",
            id,
            safe.upstreamStatus,
            safe.trace,
          );
        }
      }
      for (const [id, time] of attempts)
        if (Date.now() - time > 86400000) attempts.delete(id);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 10000);
  timer.unref();
  return {
    tick,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
