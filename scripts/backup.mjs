import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, readdirSync, unlinkSync, chmodSync } from "node:fs";
import { resolve, join } from "node:path";
const source = resolve(process.env.PURPLEPAY_DB || ".local/live.sqlite");
const directory = resolve(process.env.PURPLEPAY_BACKUP_DIR || "/backups");
mkdirSync(directory, { recursive: true, mode: 0o700 });
const name = `purplepay-${new Date().toISOString().replaceAll(":", "-")}.sqlite`;
const destination = join(directory, name);
const database = new DatabaseSync(source, { readOnly: true });
try {
  await backup(database, destination);
} finally {
  database.close();
}
chmodSync(destination, 0o600);
const check = new DatabaseSync(destination, { readOnly: true });
try {
  if (check.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
    throw new Error("Backup integrity check failed");
} finally {
  check.close();
}
// Delete only this job's dated snapshots after a verified new backup exists.
const snapshots = readdirSync(directory)
  .filter((n) => /^purplepay-\d{4}-\d{2}-\d{2}T[\d.-]+Z\.sqlite$/.test(n))
  .sort()
  .reverse();
for (const old of snapshots.slice(30)) unlinkSync(join(directory, old));
console.log(`Verified backup: ${name}; retention 30 snapshots`);
