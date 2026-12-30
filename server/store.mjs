import { normalizeFluidSettings } from "../shared/fluidSettings.ts";
import { avatarUrl } from "./accounts.mjs";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { DemoError as AppError, validateSnapshot } from "./perpay.mjs";
import { createDemoSuspectedSeed } from "./suspected.mjs";
import { paymentNoticeDefaults } from "../shared/paymentNotice.ts";
export { AppError };

export class Store {
  constructor(file, mode = "demo", anonPrefix = "热心支持者——") {
    this.anonPrefix = anonPrefix;
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS local_users (
       id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,
       name TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin')),
       disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1)),avatar_id TEXT,
       email_verified_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS user_avatars(
       id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES local_users(id),
       mime TEXT NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp')),etag TEXT NOT NULL,
       size INTEGER NOT NULL CHECK(size>0 AND size<=524288 AND size=length(file)),file BLOB NOT NULL,updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS idx_user_avatars_user ON user_avatars(user_id);
      CREATE TABLE IF NOT EXISTS email_challenges(
       id TEXT PRIMARY KEY,purpose TEXT NOT NULL,email_hash TEXT NOT NULL,ip_hash TEXT NOT NULL,
       code_hash TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL,sent INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX IF NOT EXISTS idx_email_challenges_lookup ON email_challenges(purpose,email_hash,expires_at);
      CREATE TABLE IF NOT EXISTS email_sends(
       id TEXT PRIMARY KEY,email_hash TEXT NOT NULL,ip_hash TEXT NOT NULL,network_hash TEXT NOT NULL,created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS idx_email_sends_time ON email_sends(created_at);
      CREATE INDEX IF NOT EXISTS idx_email_sends_ip ON email_sends(ip_hash,created_at);
      CREATE INDEX IF NOT EXISTS idx_email_sends_email ON email_sends(email_hash,created_at);
      CREATE INDEX IF NOT EXISTS idx_email_sends_network ON email_sends(network_hash,created_at);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY,name TEXT NOT NULL,user_id TEXT,role TEXT NOT NULL DEFAULT 'guest',csrf TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY,session_id TEXT NOT NULL,user_id TEXT,name TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),note TEXT NOT NULL,request_key TEXT NOT NULL,request_json TEXT NOT NULL,provider_id TEXT UNIQUE,snapshot TEXT,credited INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,UNIQUE(session_id,request_key)) STRICT;
      CREATE TABLE IF NOT EXISTS ledger (id TEXT PRIMARY KEY,kind TEXT NOT NULL,amount INTEGER NOT NULL,name TEXT NOT NULL,note TEXT NOT NULL,reference TEXT UNIQUE NOT NULL,created INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS withdrawals (id TEXT PRIMARY KEY,amount INTEGER NOT NULL CHECK(amount>0),title TEXT NOT NULL,description TEXT NOT NULL,category TEXT NOT NULL,actor TEXT NOT NULL,filename TEXT NOT NULL,mime TEXT NOT NULL,file BLOB NOT NULL,request_key TEXT UNIQUE NOT NULL,created INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY,digest TEXT NOT NULL,created INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS donor_profiles (id TEXT PRIMARY KEY,avatar TEXT) STRICT;
      CREATE TABLE IF NOT EXISTS rates (key TEXT PRIMARY KEY,hits INTEGER NOT NULL,until INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS sso_states (state TEXT PRIMARY KEY,session_id TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS sso_used (nonce TEXT PRIMARY KEY,expires INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,details TEXT NOT NULL,created INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS ignored_credits (ledger_entry_id TEXT PRIMARY KEY,actor TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS manual_settlements (ledger_entry_id TEXT PRIMARY KEY,operation_id TEXT NOT NULL,order_id TEXT NOT NULL,mode TEXT NOT NULL,donor_id TEXT,note TEXT NOT NULL DEFAULT '',actor TEXT NOT NULL,created INTEGER NOT NULL) STRICT;
    `);
    try {
      this.transaction(() => {
        const old = this.getMeta("mode");
        if (old && old !== mode)
          throw new Error(
            "Database mode mismatch: demo and live databases must be separate",
          );
        this.setMeta("mode", mode);
        if (
          !this.db
            .prepare("PRAGMA table_info(sessions)")
            .all()
            .some((c) => c.name === "avatar")
        ) {
          this.db.exec("ALTER TABLE sessions ADD COLUMN avatar TEXT");
        }
        if (
          !this.db
            .prepare("PRAGMA table_info(sessions)")
            .all()
            .some((c) => c.name === "forum_admin")
        ) {
          this.db.exec(
            "ALTER TABLE sessions ADD COLUMN forum_admin INTEGER NOT NULL DEFAULT 0",
          );
        }
        // Attribution is fixed when ordering; later login only changes ownership.
        if (
          !this.db
            .prepare("PRAGMA table_info(orders)")
            .all()
            .some((c) => c.name === "donor_id")
        ) {
          this.db.exec("ALTER TABLE orders ADD COLUMN donor_id TEXT");
          this.db
            .prepare(
              "UPDATE orders SET donor_id=user_id WHERE user_id IS NOT NULL AND instr(name,?)<>1",
            )
            .run(this.anonPrefix);
        }
        if (!this.getMeta("project"))
          this.setMeta("project", {
            title: "让冒险，继续发生。",
            name: "开源社区共建计划",
            goal: 5000000,
            skin: "orchid",
            theme: "dark",
            vessel: "auto",
            revision: 1,
          });
        const profileCols = this.db
          .prepare("PRAGMA table_info(donor_profiles)")
          .all()
          .map((c) => c.name);
        if (!profileCols.includes("name"))
          this.db.exec(
            "ALTER TABLE donor_profiles ADD COLUMN name TEXT NOT NULL DEFAULT ''",
          );
        if (!profileCols.includes("role"))
          this.db.exec(
            "ALTER TABLE donor_profiles ADD COLUMN role TEXT NOT NULL DEFAULT 'member'",
          );
        if (!profileCols.includes("forum_admin"))
          this.db.exec(
            "ALTER TABLE donor_profiles ADD COLUMN forum_admin INTEGER NOT NULL DEFAULT 0",
          );
        if (!profileCols.includes("updated")) {
          this.db.exec(
            "ALTER TABLE donor_profiles ADD COLUMN updated INTEGER NOT NULL DEFAULT 0",
          );
          this.db.exec(`
            INSERT INTO donor_profiles(id,name,avatar,role,forum_admin,updated)
            SELECT user_id,name,avatar,
              CASE WHEN MAX(role='admin') THEN 'admin' ELSE 'member' END,
              MAX(forum_admin),MAX(expires - 7 * 86400000)
            FROM sessions WHERE user_id LIKE 'forum:%' GROUP BY user_id
            ON CONFLICT(id) DO UPDATE SET
              name=CASE WHEN donor_profiles.name='' THEN excluded.name ELSE donor_profiles.name END,
              avatar=COALESCE(donor_profiles.avatar,excluded.avatar),
              role=CASE WHEN donor_profiles.role='admin' OR excluded.role='admin' THEN 'admin' ELSE 'member' END,
              forum_admin=MAX(donor_profiles.forum_admin,excluded.forum_admin),
              updated=MAX(donor_profiles.updated,excluded.updated);
            INSERT INTO donor_profiles(id,name,updated)
            SELECT donor_id,name,MAX(created)
            FROM orders WHERE donor_id LIKE 'forum:%' GROUP BY donor_id
            ON CONFLICT(id) DO UPDATE SET
              name=CASE WHEN donor_profiles.name='' THEN excluded.name ELSE donor_profiles.name END,
              updated=MAX(donor_profiles.updated,excluded.updated);
            UPDATE sessions SET role='admin'
            WHERE user_id IN (SELECT id FROM donor_profiles WHERE role='admin');
          `);
        }
        // Keep a review trail, but never let a mutable nickname claim authority.
        for (const row of this.db
          .prepare(
            "SELECT id,name FROM donor_profiles WHERE id LIKE 'pending:%'",
          )
          .all()) {
          this.db
            .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
            .run(
              randomUUID(),
              "system",
              "admin.pending.review",
              JSON.stringify(row),
              Date.now(),
            );
          this.db.prepare("DELETE FROM donor_profiles WHERE id=?").run(row.id);
        }
        if (mode === "demo" && !this.getMeta("seeded")) this.seed();
        if (
          mode === "demo" &&
          !this.db.prepare("SELECT 1 FROM donor_profiles LIMIT 1").get()
        ) {
          const now = Date.now();
          this.db
            .prepare(
              "INSERT INTO donor_profiles(id,name,role,forum_admin,updated) VALUES ('forum:10001','社区示例管理员','admin',1,?),('forum:2','月光下的旅人','member',0,?)",
            )
            .run(now - 1800000, now - 7200000);
        }
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  getMeta(key) {
    const row = this.db.prepare("SELECT value FROM meta WHERE key=?").get(key);
    return row ? JSON.parse(row.value) : null;
  }
  setMeta(key, value) {
    this.db
      .prepare(
        "INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(key, JSON.stringify(value));
  }
  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  seed() {
    const names = [
      "晚风来信",
      "海边的风",
      this.anonPrefix + "0729",
      "一朵小云",
      "月光下的旅人",
      "今天也要早睡",
    ];
    let total = 0;
    for (let i = 0; i < 128; i++) {
      const amount =
        i === 127 ? 4128000 - total : [5000, 10000, 30000, 50000, 66000][i % 5];
      total += amount;
      this.db
        .prepare("INSERT INTO ledger VALUES (?,?,?,?,?,?,?)")
        .run(
          randomUUID(),
          "donation",
          amount,
          names[i % names.length],
          [
            "愿热爱一直有回响。",
            "一起守护我们的社区。",
            "",
            "一点心意，慢慢汇成光。",
          ][i % 4],
          `seed-${i}`,
          Date.now() - (128 - i) * 3600000,
        );
    }
    for (const [i, amount, title, category] of [
      [1, 320000, "十一月服务器与网络续费", "基础设施"],
      [2, 124000, "异地备份与安全存储", "数据安全"],
    ]) {
      const id = `receipt-demo-${i}`,
        at = Date.now() - i * 86400000;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#f7f2fb"/><text x="70" y="90" font-family="sans-serif" font-size="22" fill="#86559c">PURPLEPAY · 示例凭证</text><text x="70" y="185" font-family="sans-serif" font-size="32" fill="#302238">${title}</text><text x="70" y="280" font-family="sans-serif" font-size="64" fill="#302238">¥ ${(amount / 100).toFixed(2)}</text><path d="M70 330H830" stroke="#d4c0df"/><text x="70" y="390" font-family="sans-serif" font-size="22" fill="#75617f">用途：${category} · 开源社区共建计划</text><text x="70" y="455" font-family="sans-serif" font-size="20" fill="#75617f">此为本地预览的合成凭证，用于展示资金公示流程。</text><text x="70" y="530" font-family="sans-serif" font-size="18" fill="#75617f">${id}</text></svg>`;
      this.db
        .prepare("INSERT INTO withdrawals VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(
          id,
          amount,
          title,
          "保障项目稳定运行，费用已按对应账期归档。",
          category,
          "项目管理组",
          "示例凭证.svg",
          "image/svg+xml",
          Buffer.from(svg),
          id,
          at,
        );
      this.db
        .prepare("INSERT INTO ledger VALUES (?,?,?,?,?,?,?)")
        .run(randomUUID(), "withdrawal", -amount, "项目管理组", title, id, at);
    }
    this.setMeta("seeded", true);
  }
  session(id) {
    return this.db
      .prepare("SELECT * FROM sessions WHERE id=? AND expires>?")
      .get(id, Date.now());
  }
  createSession() {
    const row = {
      id: randomBytes(32).toString("base64url"),
      name: `${this.anonPrefix}${randomBytes(4).readUInt32BE().toString().padStart(10, "0")}`,
      csrf: randomBytes(32).toString("base64url"),
      expires: Date.now() + 7 * 86400000,
    };
    this.db
      .prepare("INSERT INTO sessions(id,name,csrf,expires) VALUES (?,?,?,?)")
      .run(row.id, row.name, row.csrf, row.expires);
    return this.session(row.id);
  }
  identity(session, userId, name, role, avatar = null, forumAdmin = false) {
    return this.transaction(() => {
      return this.rotateIdentity(
        session,
        userId,
        name,
        role,
        avatar,
        forumAdmin,
      );
    });
  }
  rotateIdentity(
    session,
    userId,
    name,
    role,
    avatar = null,
    forumAdmin = false,
  ) {
    const next = this.createSession();
    let effectiveRole = role;
    if (userId.startsWith("forum:")) {
      this.db
        .prepare(
          `INSERT INTO donor_profiles(id,avatar,name,role,forum_admin,updated) VALUES (?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET
               avatar=excluded.avatar,
               name=excluded.name,
               role=CASE WHEN donor_profiles.role='admin' OR excluded.role='admin' THEN 'admin' ELSE 'member' END,
               forum_admin=excluded.forum_admin,
               updated=excluded.updated`,
        )
        .run(userId, avatar, name, "member", forumAdmin ? 1 : 0, Date.now());
      const stored = this.db
        .prepare("SELECT role FROM donor_profiles WHERE id=?")
        .get(userId)?.role;
      if (stored === "admin") effectiveRole = "admin";
    }
    this.db
      .prepare(
        "UPDATE sessions SET user_id=?,name=?,role=?,avatar=?,forum_admin=? WHERE id=?",
      )
      .run(userId, name, effectiveRole, avatar, forumAdmin ? 1 : 0, next.id);
    // Preserve ownership for pending orders and already-confirmed anonymous contributions.
    this.db
      .prepare(
        "UPDATE orders SET session_id=?,user_id=? WHERE session_id=? AND user_id IS NULL",
      )
      .run(next.id, userId, session.id);
    this.db.prepare("DELETE FROM sessions WHERE id=?").run(session.id);
    return this.session(next.id);
  }
  members(config = {}) {
    const envIds = config.forumAdminIds || [];
    const rows = this.db
      .prepare(
        `SELECT id,name,avatar,role,forum_admin,updated,NULL email,0 disabled FROM donor_profiles WHERE id LIKE 'forum:%'
 UNION ALL SELECT id,name,avatar_id,role,0,updated_at,email,disabled FROM local_users`,
      )
      .all();
    const seen = new Set(rows.map((r) => r.id));
    for (const uid of envIds) {
      const id = `forum:${uid}`;
      if (!seen.has(id))
        rows.push({
          id,
          name: "",
          avatar: null,
          role: "admin",
          forum_admin: 0,
          updated: 0,
        });
    }
    return rows
      .map((row) => {
        const uid = row.id.startsWith("forum:") ? row.id.slice(6) : null;
        const pending = Boolean(uid && !row.name);
        const envAdmin = Boolean(
          (uid && envIds.includes(uid)) ||
          (row.email && config.adminEmails?.includes(row.email)),
        );
        const role = envAdmin || row.role === "admin" ? "admin" : "member";
        return {
          id: row.id,
          uid,
          email: row.email ?? null,
          disabled: Boolean(row.disabled),
          authType: row.id.startsWith("local:") ? "local" : "forum",
          name: row.name || "论坛用户 #" + uid,
          avatarUrl: avatarUrl(row.avatar, config),
          role,
          pending,
          envAdmin,
          forumAdmin: row.forum_admin === 1,
          updated: row.updated,
        };
      })
      .sort((a, b) =>
        a.role !== b.role
          ? a.role === "admin"
            ? -1
            : 1
          : b.updated - a.updated || a.id.localeCompare(b.id),
      );
  }
  grantAdmin(session, rawTarget) {
    // Always interpret digits as an immutable SSO subject, never a display name.
    const uid =
      typeof rawTarget === "string" &&
      /^(?:forum:)?(\d{1,18})$/.exec(rawTarget)?.[1];
    if (!uid) throw new AppError(400, "请输入论坛数字 UID 或 forum:UID。");
    const id = "forum:" + uid;
    return this.transaction(() => {
      const now = Date.now();
      this.db
        .prepare(
          "INSERT INTO donor_profiles(id,name,role,updated) VALUES (?,'','admin',?) ON CONFLICT(id) DO UPDATE SET role='admin',updated=excluded.updated",
        )
        .run(id, now);
      this.db
        .prepare("UPDATE sessions SET role='admin' WHERE user_id=?")
        .run(id);
      this.db
        .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
        .run(
          randomUUID(),
          session.name,
          "admin.grant",
          JSON.stringify({ id }),
          now,
        );
      return id;
    });
  }
  revokeAdmin(session, targetId, envAdminIds = []) {
    if (!/^forum:\d{1,18}$/.test(targetId))
      throw new AppError(400, "成员标识无效。");
    if (targetId === session.user_id)
      throw new AppError(409, "不能移除当前登录账号的管理员权限。");
    if (
      targetId.startsWith("forum:") &&
      envAdminIds.includes(targetId.slice(6))
    )
      throw new AppError(409, "该账号由环境变量白名单授权，请修改服务器配置。");
    return this.transaction(() => {
      const now = Date.now();
      this.db
        .prepare("UPDATE donor_profiles SET role='member' WHERE id=?")
        .run(targetId);
      this.db
        .prepare("UPDATE sessions SET role='member' WHERE user_id=?")
        .run(targetId);
      this.db
        .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
        .run(
          randomUUID(),
          session.name,
          "admin.revoke",
          JSON.stringify({ id: targetId }),
          now,
        );
    });
  }
  rate(key, max, period) {
    return this.transaction(() => {
      const now = Date.now();
      this.db.prepare("DELETE FROM rates WHERE until<?").run(now);
      const row = this.db.prepare("SELECT * FROM rates WHERE key=?").get(key);
      if (row && row.hits >= max)
        throw new AppError(
          429,
          `操作有些频繁，请在 ${Math.ceil((row.until - now) / 1000)} 秒后重试。`,
        );
      this.db
        .prepare(
          "INSERT INTO rates VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET hits=hits+1",
        )
        .run(key, now + period);
    });
  }
  summary() {
    const project = this.getMeta("project");
    const totals = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount),0) balance, COALESCE(SUM(CASE WHEN kind IN ('donation','adjustment') THEN amount ELSE 0 END),0) raised, -COALESCE(SUM(CASE WHEN kind='withdrawal' THEN amount ELSE 0 END),0) withdrawn, COUNT(CASE WHEN kind='donation' THEN 1 END) contributions FROM ledger`,
      )
      .get();
    return {
      ...totals,
      project: {
        theme: "dark",
        vessel: "auto",
        ...paymentNoticeDefaults,
        ...project,
        ...normalizeFluidSettings(project),
      },
      updatedAt:
        this.db.prepare("SELECT MAX(created) t FROM ledger").get().t ||
        Date.now(),
    };
  }
  ledger(kind = "all", page = 1, sort = "latest") {
    if (sort === "cumulative" && kind !== "withdrawal")
      return this.donorRanking(page);
    const where = kind === "all" ? "" : "WHERE kind=?";
    const args = kind === "all" ? [] : [kind];
    return {
      rows: this.db
        .prepare(
          `SELECT *, CASE WHEN reference LIKE 'order:%' THEN (SELECT donor_id IS NULL FROM orders WHERE id=substr(ledger.reference,7,36)) WHEN reference LIKE 'seed-%' THEN instr(name,?)=1 ELSE 0 END anonymous FROM ledger ${where} ORDER BY created DESC,id LIMIT 10 OFFSET ?`,
        )
        .all(this.anonPrefix, ...args, (page - 1) * 10),
      total: this.db
        .prepare(`SELECT count(*) total FROM ledger ${where}`)
        .get(...args).total,
    };
  }
  donorRanking(page = 1) {
    // Only synthetic seed rows may group by demo name. Real people group by immutable account ID.
    const base = `WITH contributions AS (
      SELECT id, credited amount, name, created, rowid sequence,
        CASE WHEN donor_id IS NULL THEN 'anonymous:' || id ELSE 'account:' || donor_id END donor,
        donor_id IS NULL anonymous
      FROM orders WHERE credited > 0
      UNION ALL
      SELECT id, amount, name, created, rowid sequence,
        CASE WHEN ? = 'demo' AND instr(name,?)<>1 THEN 'seed:' || name ELSE 'legacy:' || id END donor,
        instr(name,?)=1 anonymous
      FROM ledger WHERE kind='donation' AND reference LIKE 'seed-%'
    ), ranked AS (
      SELECT id, name, created, anonymous,
        SUM(amount) OVER (PARTITION BY donor) amount,
        COUNT(*) OVER (PARTITION BY donor) count,
        ROW_NUMBER() OVER (PARTITION BY donor ORDER BY created DESC,sequence DESC,id) latest
      FROM contributions
    )`;
    const mode = this.getMeta("mode");
    return {
      rows: this.db
        .prepare(
          `${base} SELECT id,'donation' kind,amount,name,'' note,'' reference,created,count,anonymous
        FROM ranked WHERE latest=1 ORDER BY amount DESC,created DESC,id LIMIT 10 OFFSET ?`,
        )
        .all(mode, this.anonPrefix, this.anonPrefix, (page - 1) * 10),
      total: this.db
        .prepare(`${base} SELECT COUNT(*) total FROM ranked WHERE latest=1`)
        .get(mode, this.anonPrefix, this.anonPrefix).total,
    };
  }
  donorAvatar(entry, sort) {
    const orderId =
      sort === "cumulative"
        ? entry.id
        : /^order:([a-f0-9-]{36}):\d+$/.exec(entry.reference)?.[1];
    if (!orderId) return null;
    return (
      this.db
        .prepare(
          "SELECT p.avatar FROM orders o JOIN donor_profiles p ON p.id=o.donor_id WHERE o.id=?",
        )
        .get(orderId)?.avatar ?? null
    );
  }
  receipts() {
    return this.db
      .prepare(
        "SELECT id,amount,title,description,category,actor,filename,mime,created FROM withdrawals ORDER BY created DESC",
      )
      .all();
  }
  order(id) {
    const row = this.db.prepare("SELECT * FROM orders WHERE id=?").get(id);
    return row
      ? {
          ...row,
          snapshot: row.snapshot ? JSON.parse(row.snapshot) : null,
          request: JSON.parse(row.request_json),
        }
      : null;
  }
  prepare(session, input, config) {
    return this.transaction(() => {
      const prev = this.db
        .prepare("SELECT id FROM orders WHERE session_id=? AND request_key=?")
        .get(session.id, input.requestKey);
      if (prev) {
        const row = this.order(prev.id);
        if (row.amount !== input.amount || row.note !== input.note)
          throw new AppError(
            409,
            "这笔订单的金额已固定，请返回原订单或重新发起。",
          );
        return row;
      }
      const pending = this.db
        .prepare(
          `SELECT count(*) n FROM orders WHERE session_id=? AND credited=0 AND created>?`,
        )
        .get(session.id, Date.now() - 600000).n;
      if (pending >= 3)
        throw new AppError(
          429,
          "还有待完成的订单，请先完成付款或等待二维码过期。",
        );
      const id = randomUUID();
      const request = {
        idempotency_key: `purplepay-${id}`,
        merchant_order_no: id,
        amount_cents: input.amount,
        product_name: this.getMeta("project").name,
        note: input.note,
        ...(config.demo
          ? {}
          : {
              notify_url: `${config.publicUrl}/webhooks/perpay`,
              return_url: `${config.publicUrl}/?order=${id}`,
            }),
      };
      this.db
        .prepare(
          "INSERT INTO orders(id,session_id,user_id,name,amount,note,request_key,request_json,created,donor_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          session.id,
          session.user_id,
          session.user_id
            ? session.name
            : `${this.anonPrefix}${randomBytes(6).readUIntBE(0, 6).toString().padStart(15, "0")}`,
          input.amount,
          input.note,
          input.requestKey,
          JSON.stringify(request),
          Date.now(),
          session.user_id,
        );
      return this.order(id);
    });
  }
  apply(snapshot, event) {
    validateSnapshot(snapshot);
    return this.transaction(() => {
      if (event) {
        const existing = this.db
          .prepare("SELECT digest FROM events WHERE id=?")
          .get(event.id);
        if (existing) {
          if (existing.digest !== event.digest)
            throw new AppError(409, "相同通知编号的正文不一致");
          return false;
        }
      }
      const order = this.order(snapshot.merchant_order_no);
      if (!order) throw new AppError(409, "通知对应的本地订单不存在");
      if (
        snapshot.requested_amount_cents !== order.amount ||
        (order.provider_id && order.provider_id !== snapshot.order_id)
      )
        throw new AppError(409, "订单编号或金额不匹配");
      const before = order.snapshot;
      if (
        before &&
        snapshot.version === before.version &&
        [
          "payment_status",
          "refund_status",
          "payable_amount_cents",
          "received_amount_cents",
        ].some((key) => snapshot[key] !== before[key])
      )
        throw new AppError(409, "同一订单版本的状态不一致");
      if (
        before &&
        snapshot.payable_amount_cents !== before.payable_amount_cents
      )
        throw new AppError(409, "应付金额与原订单不一致");
      let changed = false;
      if (!before || snapshot.version >= before.version) {
        if (
          snapshot.payment_status === "CONFIRMED" &&
          snapshot.received_amount_cents !== snapshot.payable_amount_cents &&
          !(
            snapshot.payment_basis === "MANUAL" &&
            Number.isSafeInteger(snapshot.received_amount_cents) &&
            snapshot.received_amount_cents > 0
          )
        )
          throw new AppError(409, "到账金额与应付金额不一致，等待人工核查");
        const credit =
          snapshot.payment_status === "CONFIRMED" &&
          snapshot.refund_status === "NONE"
            ? snapshot.received_amount_cents
            : 0;
        const delta = credit - order.credited;
        if (delta !== 0) {
          const initial = !this.db
            .prepare(
              "SELECT 1 FROM ledger WHERE reference LIKE ? AND kind='donation'",
            )
            .get(`order:${order.id}:%`);
          this.db
            .prepare("INSERT INTO ledger VALUES (?,?,?,?,?,?,?)")
            .run(
              randomUUID(),
              initial && delta > 0 ? "donation" : "adjustment",
              delta,
              order.name,
              delta > 0 ? order.note : "付款状态变更，资金已撤回待核查",
              `order:${order.id}:${snapshot.version}`,
              Date.now(),
            );
          changed = true;
        }
        this.db
          .prepare(
            "UPDATE orders SET provider_id=?,snapshot=?,credited=? WHERE id=?",
          )
          .run(
            snapshot.order_id,
            JSON.stringify({ ...before, ...snapshot }),
            credit,
            order.id,
          );
      }
      if (event)
        this.db
          .prepare("INSERT INTO events VALUES (?,?,?)")
          .run(event.id, event.digest, Date.now());
      return changed;
    });
  }
  withdraw(session, input, file) {
    return this.transaction(() => {
      const prev = this.db
        .prepare("SELECT * FROM withdrawals WHERE request_key=?")
        .get(input.requestKey);
      if (prev) {
        if (
          prev.amount !== input.amount ||
          prev.title !== input.title ||
          prev.description !== input.description ||
          prev.category !== input.category ||
          !Buffer.from(prev.file).equals(file.buffer)
        )
          throw new AppError(409, "重复请求的凭证内容不一致");
        return prev.id;
      }
      if (this.summary().balance < input.amount)
        throw new AppError(409, "资金池余额不足，请刷新后重试。");
      const id = randomUUID(),
        now = Date.now();
      this.db
        .prepare("INSERT INTO withdrawals VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(
          id,
          input.amount,
          input.title,
          input.description,
          input.category,
          session.name,
          file.originalname,
          file.mimetype,
          file.buffer,
          input.requestKey,
          now,
        );
      this.db
        .prepare("INSERT INTO ledger VALUES (?,?,?,?,?,?,?)")
        .run(
          randomUUID(),
          "withdrawal",
          -input.amount,
          session.name,
          input.title,
          id,
          now,
        );
      this.db
        .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
        .run(
          randomUUID(),
          session.name,
          "withdrawal",
          JSON.stringify({ id, amount: input.amount }),
          now,
        );
      return id;
    });
  }
  updateProject(session, input) {
    return this.transaction(() => {
      const old = this.getMeta("project");
      if (old.revision !== input.revision)
        throw new AppError(409, "项目设置已被更新，请刷新后重试。");
      const next = { ...old, ...input, revision: old.revision + 1 };
      this.setMeta("project", next);
      this.db
        .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
        .run(
          randomUUID(),
          session.name,
          "project.update",
          JSON.stringify({ before: old, after: next }),
          Date.now(),
        );
      return next;
    });
  }
  forumUsers(config = {}) {
    const rows = this.db
      .prepare(
        "SELECT id,name,avatar,updated FROM donor_profiles WHERE (id LIKE 'forum:%' OR id LIKE 'local:%') AND name<>'' ORDER BY updated DESC,id ASC",
      )
      .all();
    return rows.map((row) => ({
      id: row.id,
      uid: row.id.slice(6),
      name: row.name,
      avatarUrl: avatarUrl(row.avatar, config),
      updated: row.updated,
    }));
  }
  resolveForumDonor(donorId) {
    if (
      typeof donorId !== "string" ||
      !/^(forum:\d{1,18}|local:[a-f0-9-]{36})$/.test(donorId)
    )
      throw new AppError(400, "请选择有效的站点用户。");
    const row =
      this.db
        .prepare(
          "SELECT id,name FROM donor_profiles WHERE id=? AND name<>'' LIMIT 1",
        )
        .get(donorId) ||
      this.db
        .prepare(
          "SELECT user_id id,name FROM sessions WHERE user_id=? AND name<>'' ORDER BY expires DESC LIMIT 1",
        )
        .get(donorId);
    if (!row)
      throw new AppError(404, "未找到该站点用户，请确认对方已登录过本站。");
    return { id: row.id, name: row.name };
  }
  unpaidOrdersForReconcile(now = Date.now()) {
    const rows = this.db
      .prepare(
        `SELECT o.id, ms.ledger_entry_id bound_ledger_entry_id
           FROM orders o
           LEFT JOIN manual_settlements ms ON ms.order_id = o.id
          WHERE o.credited = 0
            AND o.created > ?
          ORDER BY o.created DESC
          LIMIT 200`,
      )
      .all(now - 30 * 86400000);
    return rows
      .map(({ id, bound_ledger_entry_id }) => {
        const order = this.order(id);
        return order
          ? { ...order, boundLedgerEntryId: bound_ledger_entry_id || null }
          : null;
      })
      .filter(Boolean);
  }
  ignoredCreditsMap() {
    const rows = this.db.prepare("SELECT * FROM ignored_credits").all();
    return new Map(rows.map((row) => [row.ledger_entry_id, row]));
  }
  ignoreCredit(session, ledgerEntryId, note = "") {
    return this.transaction(() => {
      const now = Date.now();
      this.db
        .prepare(
          `INSERT INTO ignored_credits(ledger_entry_id,actor,note,created) VALUES (?,?,?,?)
           ON CONFLICT(ledger_entry_id) DO UPDATE SET actor=excluded.actor,note=excluded.note,created=excluded.created`,
        )
        .run(ledgerEntryId, session.name, note, now);
      this.db
        .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
        .run(
          randomUUID(),
          session.name,
          "credit.ignore",
          JSON.stringify({ ledgerEntryId, note }),
          now,
        );
    });
  }
  restoreCredit(session, ledgerEntryId) {
    return this.transaction(() => {
      const now = Date.now();
      this.db
        .prepare("DELETE FROM ignored_credits WHERE ledger_entry_id=?")
        .run(ledgerEntryId);
      this.db
        .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
        .run(
          randomUUID(),
          session.name,
          "credit.restore",
          JSON.stringify({ ledgerEntryId }),
          now,
        );
    });
  }
  manualSettlement(ledgerEntryId) {
    return (
      this.db
        .prepare("SELECT * FROM manual_settlements WHERE ledger_entry_id=?")
        .get(ledgerEntryId) || null
    );
  }
  prepareManualSettlement(session, input, config = {}) {
    const {
      ledgerEntryId,
      amountCents,
      mode,
      orderId = null,
      donorId = null,
      note,
    } = input;
    if (!["order", "forum", "anonymous"].includes(mode))
      throw new AppError(400, "请选择有效的款项归属方式。");
    if (!Number.isSafeInteger(amountCents) || amountCents < 1)
      throw new AppError(400, "待归属款项金额无效。");
    return this.transaction(() => {
      const existing = this.manualSettlement(ledgerEntryId);
      if (existing) {
        const prevOrder = this.order(existing.order_id);
        if (!prevOrder)
          throw new AppError(409, "历史手动归属记录关联的订单不存在。");
        if (prevOrder.credited > 0) {
          return {
            operationId: existing.operation_id,
            order: prevOrder,
            createdNewOrder: existing.mode !== "order",
            alreadyCredited: true,
          };
        }
        if (
          existing.mode !== mode ||
          (mode === "order" && orderId && existing.order_id !== orderId) ||
          (mode === "forum" && existing.donor_id !== donorId)
        ) {
          throw new AppError(
            409,
            "该笔疑似款项已有处理中的归属记录，请刷新页面核实状态。",
          );
        }
        return {
          operationId: existing.operation_id,
          order: prevOrder,
          createdNewOrder: existing.mode !== "order",
          alreadyCredited: false,
        };
      }

      const now = Date.now();
      if (mode === "order") {
        if (typeof orderId !== "string" || !orderId)
          throw new AppError(400, "请选择要关联的待付订单。");
        const target = this.order(orderId);
        if (!target) throw new AppError(404, "未找到指定的待付订单。");
        if (target.credited > 0)
          throw new AppError(409, "该笔待付订单已完成入账，无法重复关联。");
        const bound = this.db
          .prepare(
            "SELECT ledger_entry_id FROM manual_settlements WHERE order_id=? LIMIT 1",
          )
          .get(target.id);
        if (bound)
          throw new AppError(409, "该笔待付订单已被另一笔疑似款项关联。");

        let nextDonorId = target.donor_id;
        let nextUserId = target.user_id;
        let nextName = target.name;
        const nextNote = typeof note === "string" ? note : target.note;

        if (donorId) {
          const resolved = this.resolveForumDonor(donorId);
          nextDonorId = resolved.id;
          nextUserId = target.user_id || resolved.id;
          nextName = resolved.name;
        }
        if (
          nextDonorId !== target.donor_id ||
          nextName !== target.name ||
          nextNote !== target.note
        ) {
          this.db
            .prepare(
              "UPDATE orders SET donor_id=?,user_id=?,name=?,note=? WHERE id=? AND credited=0",
            )
            .run(nextDonorId, nextUserId, nextName, nextNote, target.id);
        }
        const operationId = randomUUID();
        this.db
          .prepare(
            "INSERT INTO manual_settlements(ledger_entry_id,operation_id,order_id,mode,donor_id,note,actor,created) VALUES (?,?,?,?,?,?,?,?)",
          )
          .run(
            ledgerEntryId,
            operationId,
            target.id,
            "order",
            nextDonorId,
            nextNote,
            session.name,
            now,
          );
        this.db
          .prepare("DELETE FROM ignored_credits WHERE ledger_entry_id=?")
          .run(ledgerEntryId);
        return {
          operationId,
          order: this.order(target.id),
          createdNewOrder: false,
          alreadyCredited: false,
        };
      }

      const cleanNote = typeof note === "string" ? note : "";
      let targetDonorId = null;
      let targetUserId = null;
      let targetName = `${this.anonPrefix}${randomBytes(6).readUIntBE(0, 6).toString().padStart(15, "0")}`;
      if (mode === "forum") {
        const resolved = this.resolveForumDonor(donorId);
        targetDonorId = resolved.id;
        targetUserId = resolved.id;
        targetName = resolved.name;
      }
      const id = randomUUID();
      const requestKey = `manual:${ledgerEntryId}`;
      const request = {
        idempotency_key: `purplepay-${id}`,
        merchant_order_no: id,
        amount_cents: amountCents,
        product_name: this.getMeta("project").name,
        note: cleanNote,
        ...(config.demo
          ? {}
          : {
              notify_url: `${config.publicUrl}/webhooks/perpay`,
              return_url: `${config.publicUrl}/?order=${id}`,
            }),
      };
      this.db
        .prepare(
          "INSERT INTO orders(id,session_id,user_id,name,amount,note,request_key,request_json,created,donor_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          session.id,
          targetUserId,
          targetName,
          amountCents,
          cleanNote,
          requestKey,
          JSON.stringify(request),
          now,
          targetDonorId,
        );
      const operationId = randomUUID();
      this.db
        .prepare(
          "INSERT INTO manual_settlements(ledger_entry_id,operation_id,order_id,mode,donor_id,note,actor,created) VALUES (?,?,?,?,?,?,?,?)",
        )
        .run(
          ledgerEntryId,
          operationId,
          id,
          mode,
          targetDonorId,
          cleanNote,
          session.name,
          now,
        );
      this.db
        .prepare("DELETE FROM ignored_credits WHERE ledger_entry_id=?")
        .run(ledgerEntryId);
      return {
        operationId,
        order: this.order(id),
        createdNewOrder: true,
        alreadyCredited: false,
      };
    });
  }
  recordManualAudit(session, details) {
    this.db
      .prepare("INSERT INTO audit VALUES (?,?,?,?,?)")
      .run(
        randomUUID(),
        session.name,
        "credit.settle",
        JSON.stringify(details),
        Date.now(),
      );
  }
  ensureDemoSuspected() {
    if (this.getMeta("mode") !== "demo") return [];
    const existing = this.getMeta("demo_unmatched_credits");
    if (Array.isArray(existing)) return existing;
    return this.transaction(() => {
      const check = this.getMeta("demo_unmatched_credits");
      if (Array.isArray(check)) return check;
      const now = Date.now();
      const seed = createDemoSuspectedSeed(now, this.anonPrefix);
      for (const item of seed.orders) {
        const snapshot = {
          order_id: item.providerId,
          merchant_order_no: item.id,
          currency: "CNY",
          requested_amount_cents: item.amount,
          payable_amount_cents: item.payable,
          received_amount_cents: null,
          payment_status: "UNPAID",
          payment_basis: "NONE",
          refund_status: "NONE",
          version: 1,
          checkout_status: "EXPIRED",
          expires_at: new Date(item.created + 600000).toISOString(),
        };
        const request = {
          idempotency_key: `purplepay-${item.id}`,
          merchant_order_no: item.id,
          amount_cents: item.amount,
          product_name: this.getMeta("project").name,
          note: item.note,
        };
        this.db
          .prepare(
            "INSERT INTO orders(id,session_id,user_id,name,amount,note,request_key,request_json,provider_id,snapshot,credited,created,donor_id) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?)",
          )
          .run(
            item.id,
            "demo-reconcile-seed",
            item.donorId,
            item.name,
            item.amount,
            item.note,
            `demo-seed:${item.id}`,
            JSON.stringify(request),
            item.providerId,
            JSON.stringify(snapshot),
            item.created,
            item.donorId,
          );
      }
      this.setMeta("demo_unmatched_credits", seed.credits);
      return seed.credits;
    });
  }
  consumeDemoCredit(ledgerEntryId) {
    if (this.getMeta("mode") !== "demo") return;
    const credits = this.getMeta("demo_unmatched_credits");
    if (!Array.isArray(credits)) return;
    this.setMeta(
      "demo_unmatched_credits",
      credits.filter((c) => c.ledger_entry_id !== ledgerEntryId),
    );
  }
  close() {
    this.db.close();
  }
}
