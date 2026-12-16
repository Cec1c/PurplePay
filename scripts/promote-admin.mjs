import { existsSync } from "node:fs";
import { Accounts, normalizeEmail } from "../server/accounts.mjs";
import { Store } from "../server/store.mjs";
import { configuration } from "../server/config.mjs";

if (existsSync(".env")) process.loadEnvFile(".env");
const [raw, action = "--promote", ...extra] = process.argv.slice(2);
if (
  !raw ||
  extra.length ||
  !["--promote", "--demote", "--enable"].includes(action)
) {
  console.error(
    "用法 node scripts/promote-admin.mjs <email> [--promote|--demote|--enable]",
  );
  process.exitCode = 1;
} else {
  const config = configuration();
  if (!existsSync(config.database))
    throw new Error("找不到站点数据库，请先启动站点并完成注册。");
  const store = new Store(config.database, config.mode, config.anonPrefix);
  try {
    const accounts = new Accounts(store, config);
    const user = accounts.byEmail(normalizeEmail(raw));
    if (!user) throw new Error("未找到该账号。");
    const actor = { name: "CLI" };
    if (action === "--enable") accounts.manage(actor, user.id, "status", false);
    else
      accounts.manage(
        actor,
        user.id,
        "role",
        action === "--demote" ? "member" : "admin",
      );
    console.log("账号已更新", user.id, action);
  } finally {
    store.close();
  }
}
