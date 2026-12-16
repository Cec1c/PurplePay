import type { Bootstrap, Entry, Pool, Receipt } from "./types";

export const PERSISTENT_POOL_KEY = "purplepay-swr-v1";
const SCHEMA_VERSION = 1;
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 60 * 1000;
const MAX_TOTAL_BYTES = 192 * 1024;

export const isCount = (value: number) =>
  Number.isSafeInteger(value) && value >= 0;
export const isTimestamp = (value: number) =>
  isCount(value) && Number.isFinite(new Date(value).getTime());

function validRow(row: Entry | Receipt) {
  return (
    typeof row?.id === "string" &&
    Number.isSafeInteger(row.amount) &&
    isTimestamp(row.created)
  );
}

export type PersistedPoolBundle = {
  version: 1;
  asset: string;
  savedAt: number;
  bootstrap?: Bootstrap;
  ledger?: { rows: Entry[]; total: number };
  receipts?: Receipt[];
};

const GUEST_VIEWER: Bootstrap["viewer"] = {
  name: "",
  authenticated: false,
  role: "guest",
  avatarUrl: null,
  forumAdmin: false,
};

function getStorage(): Storage | null {
  try {
    if (typeof globalThis.localStorage === "undefined") return null;
    const storage = globalThis.localStorage;
    if (
      !storage ||
      typeof storage.getItem !== "function" ||
      typeof storage.setItem !== "function" ||
      typeof storage.removeItem !== "function"
    ) {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

export function detectLoadedAsset(): string {
  if (typeof document === "undefined") return "";
  try {
    return (
      document
        .querySelector<HTMLScriptElement>('script[type="module"][src]')
        ?.getAttribute("src") || ""
    );
  } catch {
    return "";
  }
}

export function sanitizeBootstrapForCache(
  value: Bootstrap,
): Bootstrap | undefined {
  if (
    !value ||
    value.mode !== "live" ||
    !isCount(value.contributions) ||
    !Number.isSafeInteger(value.balance) ||
    !Number.isSafeInteger(value.project?.goal) ||
    value.project.goal <= 0 ||
    !isTimestamp(value.updatedAt)
  )
    return undefined;
  return {
    ...value,
    csrf: "",
    viewer: { ...GUEST_VIEWER },
  };
}

export function clearPersistedPoolCache(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(PERSISTENT_POOL_KEY);
  } catch {
    /* Ignore storage errors. */
  }
}

export function readPersistedPool(
  expectedAsset = detectLoadedAsset(),
  now: () => number = () => Date.now(),
): PersistedPoolBundle | null {
  const storage = getStorage();
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(PERSISTENT_POOL_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearPersistedPoolCache();
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    clearPersistedPoolCache();
    return null;
  }
  const bundle = parsed as Partial<PersistedPoolBundle>;
  const ts = now();
  if (
    bundle.version !== SCHEMA_VERSION ||
    typeof bundle.asset !== "string" ||
    typeof bundle.savedAt !== "number" ||
    !isTimestamp(bundle.savedAt) ||
    ts - bundle.savedAt > MAX_AGE_MS ||
    bundle.savedAt - ts > MAX_FUTURE_SKEW_MS
  ) {
    clearPersistedPoolCache();
    return null;
  }
  if (expectedAsset && bundle.asset && bundle.asset !== expectedAsset) {
    clearPersistedPoolCache();
    return null;
  }
  const sanitizedBootstrap = bundle.bootstrap
    ? sanitizeBootstrapForCache(bundle.bootstrap)
    : undefined;
  if (!sanitizedBootstrap) {
    clearPersistedPoolCache();
    return null;
  }
  return {
    version: 1,
    asset: bundle.asset,
    savedAt: bundle.savedAt,
    bootstrap: sanitizedBootstrap,
    ledger:
      bundle.ledger &&
      Array.isArray(bundle.ledger.rows) &&
      isCount(bundle.ledger.total) &&
      bundle.ledger.rows.every(
        (row) =>
          validRow(row) &&
          typeof row.name === "string" &&
          typeof row.note === "string" &&
          (row.count === undefined || isCount(row.count)),
      )
        ? bundle.ledger
        : undefined,
    receipts:
      Array.isArray(bundle.receipts) &&
      bundle.receipts.every(
        (row) =>
          validRow(row) &&
          row.amount > 0 &&
          typeof row.title === "string" &&
          typeof row.category === "string",
      )
        ? bundle.receipts
        : undefined,
  };
}

function saveBundle(bundle: PersistedPoolBundle): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const encoded = JSON.stringify(bundle);
    if (encoded.length * 2 > MAX_TOTAL_BYTES) {
      const trimmed: PersistedPoolBundle = {
        version: 1,
        asset: bundle.asset,
        savedAt: bundle.savedAt,
        bootstrap: bundle.bootstrap,
      };
      const trimmedEncoded = JSON.stringify(trimmed);
      if (trimmedEncoded.length * 2 > MAX_TOTAL_BYTES) return;
      storage.setItem(PERSISTENT_POOL_KEY, trimmedEncoded);
      return;
    }
    storage.setItem(PERSISTENT_POOL_KEY, encoded);
  } catch {
    /* Ignore quota / privacy mode errors. */
  }
}

export function writePersistedBootstrap(
  value: Bootstrap,
  expectedAsset = detectLoadedAsset(),
  now: () => number = () => Date.now(),
): void {
  if (value.mode !== "live") {
    clearPersistedPoolCache();
    return;
  }
  const sanitized = sanitizeBootstrapForCache(value);
  if (!sanitized) return;
  const current = readPersistedPool(expectedAsset, now);
  saveBundle({
    version: 1,
    asset: expectedAsset,
    savedAt: now(),
    bootstrap: sanitized,
    ledger: current?.ledger,
    receipts: current?.receipts,
  });
}

export function writePersistedPoolUpdate(
  update: Pool,
  expectedAsset = detectLoadedAsset(),
  now: () => number = () => Date.now(),
): void {
  const current = readPersistedPool(expectedAsset, now);
  if (!current?.bootstrap) return;
  saveBundle({
    ...current,
    savedAt: now(),
    bootstrap: {
      ...current.bootstrap,
      ...update,
      csrf: "",
      viewer: { ...GUEST_VIEWER },
    },
  });
}

export function writePersistedLedgerAndReceipts(
  ledger: { rows: Entry[]; total: number } | undefined,
  receipts: Receipt[] | undefined,
  expectedAsset = detectLoadedAsset(),
  now: () => number = () => Date.now(),
): void {
  const current = readPersistedPool(expectedAsset, now);
  if (!current?.bootstrap) return;
  saveBundle({
    ...current,
    savedAt: now(),
    ledger: ledger ?? current.ledger,
    receipts: receipts ?? current.receipts,
  });
}
