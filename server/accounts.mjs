import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { validateAvatar } from "./avatar.mjs";
import { normalizeEmail } from "./email.mjs";
import ipaddr from "ipaddr.js";
import { DemoError as AppError } from "./perpay.mjs";
import { mailReady, sendVerificationMail } from "./mailer.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const seconds = () => Math.floor(Date.now() / 1000);
export { normalizeEmail };
function nickname(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || [...name].length > 32 || /\p{Cc}/u.test(name))
    throw new AppError(400, "昵称应为 1–32 个字符。");
  return name;
}
function password(value) {
  if (
    typeof value !== "string" ||
    [...value].length < 8 ||
    [...value].length > 128 ||
    value.includes("\0")
  )
    throw new AppError(400, "密码应为 8–128 个字符，不能包含空字符。");
  return value;
}
const derive = (value, salt) =>
  scryptSync(value, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
export function passwordHash(value) {
  const salt = randomBytes(16);
  return (
    "scrypt$16384$8$1$" +
    salt.toString("hex") +
    "$" +
    derive(password(value), salt).toString("hex")
  );
}
export function passwordMatches(value, record) {
  // Unknown accounts perform the same key derivation.
  const [, salt, key] =
    /^scrypt\$16384\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(record) || [];
  const result = derive(
    password(value),
    salt ? Buffer.from(salt, "hex") : Buffer.alloc(16),
  );
  return (
    timingSafeEqual(result, key ? Buffer.from(key, "hex") : Buffer.alloc(64)) &&
    Boolean(key)
  );
}
export function avatarUrl(avatar, config) {
  if (!avatar) return null;
  if (/^[a-f0-9]{32}$/.test(avatar)) return "/api/avatars/" + avatar;
  if (config.forumUrl && /^[a-f0-9]{32}\.png$/.test(avatar))
    return config.forumUrl + "/avatars/" + avatar;
  return null;
}
function addressHashes(ip) {
  let address;
  try {
    address = ipaddr.process(ip);
  } catch {
    throw new AppError(400, "无法验证网络地址。");
  }
  const canonical = address.toString();
  const network =
    address.kind() === "ipv6"
      ? address.parts
          .slice(0, 4)
          .map((part) => part.toString(16))
          .join(":") + "::/64"
      : canonical;
  return {
    ip_hash: hash("mail-ip:" + canonical),
    network_hash: hash("mail-network:" + network),
  };
}
function limited(wait) {
  return Object.assign(
    new AppError(429, `发送过于频繁，请在 ${wait} 秒后重试。`),
    { retryAfter: wait },
  );
}
function checkLimits(db, keys, mail, now) {
  const hour = 3600,
    day = 86400;
  const windows = [
    ["ip_hash", 60, 1],
    ["ip_hash", hour, 3],
    ["ip_hash", day, 10],
    ["email_hash", 60, 1],
    ["email_hash", hour, 3],
    ["email_hash", day, 5],
    ["network_hash", hour, 5],
    ["network_hash", day, 15],
    [null, hour, 30],
    [null, day, mail.daily ?? 90],
    [null, 30 * day, mail.monthly ?? 2500],
  ];
  let wait = 0;
  for (const [column, duration, cap] of windows) {
    // Nth newest event determines the release time even if the cap was reduced.
    const row = db
      .prepare(
        `SELECT created_at FROM email_sends WHERE created_at>? ${column ? "AND " + column + "=?" : ""} ORDER BY created_at DESC LIMIT 1 OFFSET ?`,
      )
      .get(now - duration, ...(column ? [keys[column]] : []), cap - 1);
    if (row) wait = Math.max(wait, row.created_at + duration - now);
  }
  if (wait) throw limited(wait);
}

export class Accounts {
  active = 0;
  constructor(store, config, send = sendVerificationMail) {
    this.store = store;
    this.db = store.db;
    this.config = config;
    this.send = send;
  }
  byEmail(email) {
    return this.db
      .prepare("SELECT * FROM local_users WHERE email=?")
      .get(email);
  }
  byId(id) {
    return this.db.prepare("SELECT * FROM local_users WHERE id=?").get(id);
  }
  isEnv(email) {
    return this.config.adminEmails?.includes(email) ?? false;
  }
  role(user) {
    return this.isEnv(user.email) ? "admin" : user.role;
  }
  registrationAllowed() {
    if (this.config.allowRegistration === false)
      throw new AppError(403, "本站已关闭新用户注册。");
  }
  reserve(purpose, email, ip, now = seconds()) {
    const keys = { email_hash: hash(email), ...addressHashes(ip) };
    const id = randomBytes(32).toString("hex");
    const code = String(randomInt(1000000)).padStart(6, "0");
    return this.store.transaction(() => {
      const user = this.byEmail(email);
      if (purpose === "register" && user)
        throw new AppError(409, "该邮箱已注册，请直接登录。");
      checkLimits(this.db, keys, this.config.mail, now);
      this.db
        .prepare("DELETE FROM email_sends WHERE created_at<=?")
        .run(now - 30 * 86400);
      this.db
        .prepare(
          "DELETE FROM email_challenges WHERE expires_at<=? OR (email_hash=? AND purpose=?)",
        )
        .run(now, keys.email_hash, purpose);
      this.db
        .prepare("INSERT INTO email_sends VALUES(?,?,?,?,?)")
        .run(id, keys.email_hash, keys.ip_hash, keys.network_hash, now);
      this.db
        .prepare(
          "INSERT INTO email_challenges(id,purpose,email_hash,ip_hash,code_hash,expires_at) VALUES(?,?,?,?,?,?)",
        )
        .run(
          id,
          purpose,
          keys.email_hash,
          keys.ip_hash,
          hash(id + ":" + code),
          now + 600,
        );
      return { id, code, deliver: purpose === "register" || Boolean(user) };
    });
  }
  async issue(purpose, input, ip) {
    if (purpose === "register") this.registrationAllowed();
    if (!mailReady(this.config.mail))
      throw new AppError(503, "邮箱发信未就绪，请联系管理员配置发信服务。");
    if (this.active >= 2) throw limited(5);
    const email = normalizeEmail(input);
    const { id, code, deliver } = this.reserve(purpose, email, ip);
    const receipt = { challengeId: id, expiresIn: 600, retryAfter: 60 };
    const dispatch = async () => {
      try {
        if (!deliver) return;
        await this.send(
          {
            purpose,
            code,
            to: email,
            challengeId: id,
            publicUrl: this.config.publicUrl,
          },
          this.config.mail,
        );
        // A late delivery must not reactivate a superseded challenge.
        this.db
          .prepare("UPDATE email_challenges SET sent=1 WHERE id=?")
          .run(id);
      } finally {
        this.active--;
      }
    };
    this.active++;
    if (purpose === "reset_password") {
      // Return the same receipt before provider IO, including for unknown accounts.
      // Failed deliveries consume quota and leave the challenge inactive.
      setImmediate(() => void dispatch().catch(() => {}));
    } else await dispatch();
    return receipt;
  }
  consume(purpose, input, ip, session) {
    const { challengeId, code } = input;
    const registering = purpose === "register";
    if (registering) this.registrationAllowed();
    const email = normalizeEmail(input.email);
    const name = registering ? nickname(input.name) : null;
    const value = password(input.password);
    const invalid = new AppError(400, "验证码错误或已失效，请重新检查。");
    if (typeof challengeId !== "string" || !/^[a-f0-9]{64}$/.test(challengeId))
      throw invalid;
    const result = this.store.transaction(() => {
      const row = this.db
        .prepare("SELECT * FROM email_challenges WHERE id=?")
        .get(challengeId);
      if (
        !row ||
        row.purpose !== purpose ||
        !row.sent ||
        row.attempts >= 5 ||
        row.expires_at <= seconds() ||
        row.email_hash !== hash(email) ||
        row.ip_hash !== addressHashes(ip).ip_hash
      )
        throw invalid;
      if (
        typeof code !== "string" ||
        !/^\d{6}$/.test(code) ||
        !timingSafeEqual(
          Buffer.from(row.code_hash),
          Buffer.from(hash(challengeId + ":" + code)),
        )
      ) {
        this.db
          .prepare("UPDATE email_challenges SET attempts=attempts+1 WHERE id=?")
          .run(challengeId);
        return null; // Commit the failed attempt before reporting the error.
      }
      const now = Date.now(),
        user = this.byEmail(email);
      this.db
        .prepare(
          "DELETE FROM email_challenges WHERE purpose=? AND email_hash=?",
        )
        .run(purpose, row.email_hash);
      if (registering) {
        if (user) throw new AppError(409, "该邮箱已注册。");
        const id = "local:" + randomUUID();
        const first =
          this.config.bootstrapFirstAdmin &&
          !this.db.prepare("SELECT 1 FROM local_users LIMIT 1").get();
        const role = first || this.isEnv(email) ? "admin" : "member";
        this.db
          .prepare(
            "INSERT INTO local_users(id,email,password_hash,name,role,email_verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
          )
          .run(id, email, passwordHash(value), name, role, now, now, now);
        return this.signIn(session, this.byId(id));
      }
      if (!user) throw invalid;
      this.setPassword(user, value);
      return true;
    });
    if (!result) throw invalid;
    return result;
  }
  login(input, session) {
    const email = normalizeEmail(input.email);
    const user = this.byEmail(email);
    if (!passwordMatches(input.password, user?.password_hash))
      throw new AppError(401, "邮箱或密码不正确。");
    return this.store.transaction(() => {
      const current = this.byEmail(email);
      if (!current || current.password_hash !== user.password_hash)
        throw new AppError(401, "请重新登录。");
      return this.signIn(session, current);
    });
  }
  signIn(session, user) {
    if (user.disabled) throw new AppError(403, "账号已禁用，请联系管理员。");
    this.sync(user);
    return this.store.rotateIdentity(
      session,
      user.id,
      user.name,
      this.role(user),
      user.avatar_id,
    );
  }
  sync(user) {
    const role = this.role(user);
    this.db
      .prepare(
        `INSERT INTO donor_profiles(id,name,avatar,role,updated) VALUES(?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET name=excluded.name,avatar=excluded.avatar,role=excluded.role,updated=excluded.updated`,
      )
      .run(user.id, user.name, user.avatar_id, role, Date.now());
    this.db
      .prepare("UPDATE sessions SET name=?,avatar=?,role=? WHERE user_id=?")
      .run(user.name, user.avatar_id, role, user.id);
  }
  setPassword(user, value) {
    this.db
      .prepare("UPDATE local_users SET password_hash=?,updated_at=? WHERE id=?")
      .run(passwordHash(value), Date.now(), user.id);
    this.db.prepare("DELETE FROM sessions WHERE user_id=?").run(user.id);
    this.db
      .prepare("DELETE FROM email_challenges WHERE email_hash=?")
      .run(hash(user.email));
  }
  changePassword(session, oldPassword, next) {
    return this.store.transaction(() => {
      if (this.store.session(session.id)?.user_id !== session.user_id)
        throw new AppError(401, "请重新登录。");
      const user = this.byId(session.user_id);
      if (!passwordMatches(oldPassword, user.password_hash))
        throw new AppError(400, "原密码不正确。");
      this.setPassword(user, next);
      return this.signIn(session, user);
    });
  }
  profile(session) {
    const user = this.byId(session.user_id);
    return {
      id: session.user_id,
      email: user?.email ?? null,
      name: session.name,
      role: session.role,
      avatarUrl: avatarUrl(session.avatar, this.config),
      authType: user ? "local" : "forum",
      createdAt: user?.created_at ?? null,
    };
  }
  update(session, changes) {
    return this.store.transaction(() => {
      const current = this.store.session(session.id);
      if (!current || current.user_id !== session.user_id)
        throw new AppError(401, "请重新登录。");
      const id = session.user_id;
      if ("name" in changes)
        this.db
          .prepare("UPDATE local_users SET name=?,updated_at=? WHERE id=?")
          .run(nickname(changes.name), Date.now(), id);
      if ("avatar" in changes) {
        const file = changes.avatar;
        this.db.prepare("DELETE FROM user_avatars WHERE user_id=?").run(id);
        let avatar = null;
        if (file !== null) {
          // All accepted PNG/JPEG/WebP uploads become metadata-free RGBA PNGs.
          const clean = validateAvatar(file?.buffer, file?.mimetype);
          if (!clean)
            throw new AppError(
              400,
              "请上传格式匹配的 PNG、JPEG 或 WebP 图片，最大 512 KB。",
            );
          avatar = randomBytes(16).toString("hex");
          this.db
            .prepare("INSERT INTO user_avatars VALUES(?,?,?,?,?,?,?)")
            .run(
              avatar,
              id,
              "image/png",
              hash(clean).slice(0, 32),
              clean.length,
              clean,
              Date.now(),
            );
        }
        this.db
          .prepare("UPDATE local_users SET avatar_id=?,updated_at=? WHERE id=?")
          .run(avatar, Date.now(), id);
      }
      this.sync(this.byId(id));
      return this.profile(this.store.session(session.id));
    });
  }
  manage(actor, id, action, value) {
    if (
      (action === "role" && !["admin", "member"].includes(value)) ||
      (action === "status" && typeof value !== "boolean")
    )
      throw new AppError(400, "成员操作参数无效。");
    if (id === actor.user_id && (action !== "role" || value === "member"))
      throw new AppError(409, "不能对当前账号执行此操作。");
    if (action === "role" && !id.startsWith("local:")) {
      if (value === "member")
        return this.store.revokeAdmin(actor, id, this.config.forumAdminIds);
      if (!/^forum:\d{1,18}$/.test(id))
        throw new AppError(400, "成员标识无效。");
      return this.store.grantAdmin(actor, id);
    }
    this.store.transaction(() => {
      const user = this.byId(id);
      if (
        !user &&
        !(
          action === "kick" &&
          id.startsWith("forum:") &&
          this.db.prepare("SELECT 1 FROM donor_profiles WHERE id=?").get(id)
        )
      )
        throw new AppError(404, "成员不存在。");
      if (
        user &&
        this.isEnv(user.email) &&
        ((action === "role" && value === "member") ||
          (action === "status" && value))
      )
        throw new AppError(409, "该账号由服务器配置保护。");
      if (action === "role") {
        this.db
          .prepare("UPDATE local_users SET role=?,updated_at=? WHERE id=?")
          .run(value, Date.now(), id);
        this.sync(this.byId(id));
      }
      if (action === "status")
        this.db
          .prepare("UPDATE local_users SET disabled=?,updated_at=? WHERE id=?")
          .run(Number(value), Date.now(), id);
      if (action === "kick" || (action === "status" && value))
        this.db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
      this.db
        .prepare("INSERT INTO audit VALUES(?,?,?,?,?)")
        .run(
          randomUUID(),
          actor.name,
          "member." + action,
          JSON.stringify({ id, value }),
          Date.now(),
        );
    });
  }
}
