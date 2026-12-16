import { crc32, deflateSync, inflateSync } from "node:zlib";
import jpeg from "jpeg-js";
import { validateAvatar } from "../server/avatar.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { Store } from "../server/store.mjs";
import { configuration } from "../server/config.mjs";
import { createApp } from "../server/app.mjs";

const email = "member@example.org",
  password = "sample passphrase",
  name = "Member",
  adminEmail = "admin@example.org";
async function fixture(t, env = {}, send) {
  const config = configuration({
    PURPLEPAY_SESSION_SECRET: "x".repeat(40),
    PURPLEPAY_ADMIN_EMAILS: adminEmail,
    MAIL_PROVIDER: "console",
    PURPLEPAY_ANON_PREFIX: "星光——",
    PURPLEPAY_TRUSTED_PROXIES: "127.0.0.1/32",
    ...env,
  });
  const store = new Store(":memory:", config.mode, config.anonPrefix);
  const messages = [];
  const runtime = createApp(config, store, {
    sendMail:
      send ??
      (async (msg) => {
        messages.push(msg);
      }),
  });
  const server = runtime.app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    runtime.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    store.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  let suffix = 0;
  async function client() {
    let cookie = "",
      csrf = "";
    const ip = "192.0.2." + ++suffix;
    async function call(
      path,
      body,
      method = body === undefined ? "GET" : "POST",
      extra = {},
    ) {
      const form = body instanceof FormData;
      const res = await fetch(base + "/api" + path, {
        method,
        redirect: "manual",
        headers: {
          cookie,
          origin: config.publicUrl,
          "x-forwarded-for": ip,
          "x-csrf-token": csrf,
          ...(!form && body !== undefined
            ? { "content-type": "application/json" }
            : {}),
          ...extra,
        },
        body: form ? body : JSON.stringify(body),
      });
      if (res.headers.has("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      const data = res.headers.get("content-type")?.includes("json")
        ? await res.json()
        : await res.text();
      if (data.csrf) csrf = data.csrf;
      return { status: res.status, data, headers: res.headers };
    }
    const boot = async () => (await call("/bootstrap")).data;
    await boot();
    const register = async (address = email) => {
      const { data, status } = await call("/auth/register/code", {
        email: address,
      });
      assert.equal(status, 200);
      const sent = messages.find((m) => m.challengeId === data.challengeId);
      assert.ok(sent);
      assert.equal(
        (
          await call("/auth/register", {
            email: address,
            challengeId: data.challengeId,
            code: sent.code,
            name,
            password,
          })
        ).status,
        200,
      );
      return boot();
    };
    return { call, register, boot, credentials: () => ({ cookie, csrf }) };
  }
  return { base, client, messages, store, db: store.db };
}
test("auth modes, same-origin and CSRF gates, missing mail, registration switch and proxy trust", async (t) => {
  const { client } = await fixture(t, {
    MAIL_PROVIDER: "resend",
    PURPLEPAY_FORUM_URL: "https://forum.example.org",
    PURPLEPAY_SSO_SECRET: "s".repeat(40),
  });
  const c = await client();
  const boot = await c.boot();
  assert.equal(boot.authMode, "local");
  assert.equal(boot.forumReady, false);
  assert.equal(boot.mailReady, false);
  assert.equal((await c.call("/auth/forum/start")).status, 503);
  assert.equal((await c.call("/auth/register/code", { email })).status, 503);
  assert.equal(
    (
      await c.call("/auth/register/code", { email }, "POST", {
        origin: "https://other.example.org",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await c.call("/auth/login", { email, password }, "POST", {
        "x-csrf-token": "bad",
      })
    ).status,
    403,
  );
  assert.equal((await c.call("/me/profile")).status, 401);
  assert.equal((await c.call("/me/avatar", {})).status, 401);
  const forum = await fixture(t, {
    PURPLEPAY_AUTH_MODE: "forum",
    PURPLEPAY_FORUM_URL: "https://forum.example.org",
    PURPLEPAY_SSO_SECRET: "s".repeat(40),
  });
  const f = await forum.client();
  assert.equal((await f.boot()).forumReady, true);
  assert.equal((await f.call("/auth/forum/start")).status, 302);
  assert.equal((await f.call("/auth/login", { email, password })).status, 403);
  const closed = await fixture(t, { PURPLEPAY_ALLOW_REGISTRATION: "false" });
  const cc = await closed.client();
  assert.equal((await cc.call("/auth/register/code", { email })).status, 403);
  assert.equal((await cc.call("/auth/register", {})).status, 403);
  const direct = await fixture(t, { PURPLEPAY_TRUSTED_PROXIES: "" });
  const a = await direct.client(),
    b = await direct.client();
  await a.register();
  const denied = await b.call("/auth/register/code", { email: adminEmail });
  assert.equal(denied.status, 429);
  assert.ok(Number(denied.headers.get("retry-after")) >= 59);
});
test("HTTP slots reject a third parallel request with a five-second retry interval", async (t) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let mark;
  const started = new Promise((resolve) => {
    mark = resolve;
  });
  let count = 0;
  const { client } = await fixture(t, {}, async () => {
    if (++count === 2) mark();
    await gate;
  });
  const [a, b, c] = await Promise.all([client(), client(), client()]);
  const pending = [
    a.call("/auth/register/code", { email }),
    b.call("/auth/register/code", { email: adminEmail }),
  ];
  try {
    await started;
    const full = await c.call("/auth/register/code", {
      email: "other@example.org",
    });
    assert.equal(full.status, 429);
    assert.equal(full.headers.get("retry-after"), "5");
  } finally {
    release();
    await Promise.all(pending);
  }
});
test("login rotates the session, merges guest ownership without changing attribution and propagates profile changes", async (t) => {
  const { client, db } = await fixture(t);
  const c = await client(),
    other = await client();
  const boot = await c.boot();
  assert.match(boot.viewer.name, /^星光——\d{10}$/);
  const registered = await c.register(" MEMBER@example.org ");
  assert.notEqual(registered.csrf, boot.csrf);
  assert.equal(registered.viewer.role, "member");
  assert.equal(registered.viewer.authType, "local");
  const profile = (await c.call("/me/profile")).data;
  assert.equal(profile.email, email);
  assert.match(profile.id, /^local:/);
  assert.equal((await c.call("/auth/register/code", { email })).status, 409);
  const order = (
    await other.call("/orders", {
      amount: 100,
      note: "",
      requestKey: randomUUID(),
    })
  ).data;
  assert.equal(
    (await other.call("/auth/login", { email, password: "bad password" }))
      .status,
    401,
  );
  assert.equal(
    (await other.call("/auth/login", { email, password })).status,
    200,
  );
  await other.boot();
  assert.equal((await other.call("/me/orders")).data.rows[0].id, order.id);
  assert.equal(
    db.prepare("SELECT donor_id FROM orders WHERE id=?").get(order.id).donor_id,
    null,
  );
  assert.equal(
    (await c.call("/me/profile", { name: " " }, "PATCH")).status,
    400,
  );
  assert.equal(
    (await c.call("/me/profile", { name: "New name" }, "PATCH")).status,
    200,
  );
  assert.equal((await other.boot()).viewer.name, "New name");
  assert.equal(
    db.prepare("SELECT name FROM donor_profiles WHERE id=?").get(profile.id)
      .name,
    "New name",
  );
  assert.equal((await c.call("/admin/members")).status, 403);
  assert.equal(
    (
      await c.call("/me/password", {
        oldPassword: "bad password",
        newPassword: "replacement",
      })
    ).status,
    400,
  );
  // Keeping the browser signed in must not keep its old bearer credentials valid.
  const old = c.credentials(),
    remote = other.credentials();
  const changed = await c.call("/me/password", {
    oldPassword: password,
    newPassword: "replacement",
  });
  assert.equal(changed.status, 200);
  assert.ok(changed.headers.get("set-cookie"));
  assert.notEqual(c.credentials().cookie, old.cookie);
  assert.notEqual(changed.data.csrf, old.csrf);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM sessions WHERE user_id=?")
      .get(profile.id).n,
    1,
  );
  for (const pair of [old, remote]) {
    const stale = await client();
    assert.equal(
      (
        await stale.call("/me/profile", undefined, "GET", {
          cookie: pair.cookie,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await stale.call("/me/profile", { name: "stale" }, "PATCH", {
          cookie: pair.cookie,
          "x-csrf-token": pair.csrf,
        })
      ).status,
      403,
    );
  }
  assert.equal(
    (
      await c.call("/me/profile", { name: "stale" }, "PATCH", {
        "x-csrf-token": old.csrf,
      })
    ).status,
    403,
  );
  assert.equal(
    (await c.call("/me/profile", { name: "Updated" }, "PATCH")).status,
    200,
  );
  assert.equal((await c.boot()).viewer.authenticated, true);
  assert.equal((await other.boot()).viewer.authenticated, false);
  assert.equal(
    (await other.call("/auth/login", { email, password })).status,
    401,
  );
  assert.equal(
    (await other.call("/auth/login", { email, password: "replacement" }))
      .status,
    200,
  );
});
test("reset uses a private, single-use challenge, suppresses unknown accounts and revokes all sessions", async (t) => {
  const { client, messages, db } = await fixture(t);
  const c = await client(),
    other = await client();
  await c.register();
  await other.call("/auth/login", { email, password });
  await other.boot();
  db.exec("UPDATE email_sends SET created_at=created_at-61");
  const missing = await c.call("/auth/password/reset-code", {
    email: "missing@example.org",
  });
  assert.equal(missing.status, 200);
  assert.equal(messages.length, 1);
  const challenge = await other.call("/auth/password/reset-code", { email });
  assert.equal(challenge.status, 200);
  assert.deepEqual(Object.keys(missing.data), Object.keys(challenge.data));
  assert.equal(messages[1].purpose, "reset_password");
  const body = {
    email,
    password: "new passphrase",
    code: messages[1].code,
    challengeId: challenge.data.challengeId,
  };
  assert.equal((await other.call("/auth/password/reset", body)).status, 200);
  assert.equal((await c.boot()).viewer.authenticated, false);
  assert.equal((await other.boot()).viewer.authenticated, false);
  assert.equal((await other.call("/auth/password/reset", body)).status, 400);
  assert.equal(
    (await c.call("/auth/login", { email, password: body.password })).status,
    200,
  );
});
test("member search, env and self protection, role change, disable, enable, kick and manual local attribution", async (t) => {
  const { client, db } = await fixture(t);
  const admin = await client(),
    member = await client();
  assert.equal((await admin.register(adminEmail)).viewer.role, "admin");
  await member.register();
  const id = (await member.call("/me/profile")).data.id;
  const owner = (await admin.call("/me/profile")).data.id;
  const change = (action, fields = {}, target = id) =>
    admin.call("/admin/members/" + action, { id: target, ...fields });
  const rows = (await admin.call("/admin/members")).data.rows;
  assert.ok(rows.some((r) => r.authType === "forum"));
  assert.ok(rows.some((r) => r.email === email && !r.disabled));
  assert.ok(rows.some((r) => r.id === owner && r.envAdmin && r.self));
  for (const query of [
    "member@example.org",
    "m***@example.org",
    "member",
    "启用",
    name,
  ]) {
    const result = await admin.call(
      "/admin/members?q=" + encodeURIComponent(query),
    );
    assert.ok(result.data.rows.some((r) => r.id === id));
  }
  assert.equal((await change("role", { role: "admin" })).status, 200);
  assert.equal((await member.boot()).viewer.role, "admin");
  for (const target of [id, owner])
    assert.equal(
      (await member.call("/admin/members/role", { id: target, role: "member" }))
        .status,
      409,
    );
  assert.equal((await change("role", { role: "member" })).status, 200);
  assert.equal((await member.call("/admin/dashboard")).status, 403);
  assert.equal((await change("status", { disabled: true })).status, 200);
  assert.equal(
    db.prepare("SELECT count(*) n FROM sessions WHERE user_id=?").get(id).n,
    0,
  );
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM audit WHERE action='member.status'")
      .get().n,
    1,
  );
  assert.equal((await member.boot()).viewer.authenticated, false);
  assert.equal(
    (await member.call("/auth/login", { email, password })).status,
    403,
  );
  assert.equal((await change("status", { disabled: false })).status, 200);
  await member.call("/auth/login", { email, password });
  await member.boot();
  assert.equal((await change("kick")).status, 200);
  assert.equal((await member.boot()).viewer.authenticated, false);
  const credits = (await admin.call("/admin/unmatched-credits")).data;
  assert.ok(credits.forumUsers.some((r) => r.id === id));
  assert.ok(credits.forumUsers.some((r) => r.id.startsWith("forum:")));
  const entry = credits.rows[0].ledgerEntryId;
  const result = await admin.call(
    "/admin/unmatched-credits/" + entry + "/settle",
    { mode: "forum", donorId: id },
  );
  assert.equal(result.status, 200);
  assert.equal(
    db
      .prepare("SELECT donor_id FROM orders WHERE id=?")
      .get(result.data.orderId).donor_id,
    id,
  );
});
// Headers alone used to pass. These fixtures contain actual scan data.
// The two WebP images are synthetic 3x2 solid colors (lossy and lossless).
const webp = Buffer.from(
  "UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoDAAIAAUAmJaACdLoAA5gA/vl9v/9g7/9B3/6Dv9Uz9H1wiyAgAA==",
  "base64",
);
const lossless = Buffer.from(
  "UklGRh4AAABXRUJQVlA4TBEAAAAvAkAAAAfQhDY1tP+BiOh/AAA=",
  "base64",
);
const jpg = jpeg.encode({
  width: 2,
  height: 2,
  data: Buffer.alloc(16, 117),
}).data;
// Synthetic 3x2 progressive JPEG, generated with Pillow to exercise multiple scans.
const progressive = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAVAQEBAAAAAAAAAAAAAAAAAAAEBf/aAAwDAQACEAMQAAABlhdV/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABDz/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPxB//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPxB//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB//9k=",
  "base64",
);
const marker = Buffer.from("avatar-check-123");
function markFrame(bytes, mime) {
  if (mime === "image/jpeg")
    return Buffer.concat([bytes.subarray(0, -2), marker, bytes.subarray(-2)]);
  const size = bytes.readUInt32LE(16);
  const end = 20 + size;
  const result = Buffer.concat([
    bytes.subarray(0, end),
    marker,
    bytes.subarray(end),
  ]);
  result.writeUInt32LE(result.length - 8, 4);
  result.writeUInt32LE(size + marker.length, 16);
  return result;
}
function uploadAvatar(client, bytes, type) {
  const form = new FormData();
  form.set("avatar", new Blob([bytes], { type }), "image");
  return client.call("/me/avatar", form);
}
function pngPixels(file, width, height, depth = 8) {
  assert.ok(file.length <= 524288);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = 6;
  const stream = file.subarray(41, -16);
  // Independently check the signature, all three envelopes and their CRCs.
  assert.deepEqual(
    file,
    Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", header),
      chunk("IDAT", stream),
      chunk("IEND"),
    ]),
  );
  const { buffer: rows, engine } = inflateSync(stream, { info: true });
  assert.equal(engine.bytesWritten, stream.length);
  const stride = (width * 4 * depth) / 8 + 1;
  assert.equal(rows.length, stride * height);
  const pixels = [];
  for (let pos = 0; pos < rows.length; pos += stride) {
    assert.equal(rows[pos], 0);
    pixels.push(rows.subarray(pos + 1, pos + stride));
  }
  return Buffer.concat(pixels);
}
const etagFor = (bytes) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 32);
function insertLegacy(db, bytes, mime) {
  const id = randomUUID().replaceAll("-", "");
  const user = db.prepare("SELECT id FROM local_users").get();
  db.prepare("INSERT INTO user_avatars VALUES(?,?,?,?,?,?,?)").run(
    id,
    user.id,
    mime,
    etagFor(bytes),
    bytes.length,
    bytes,
    Date.now(),
  );
  return "/api/avatars/" + id;
}

function chunk(name, data = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(name, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}
function makePNG(
  width = 1,
  height = 1,
  extra = Buffer.alloc(0),
  pixels = Buffer.from([0, 21, 32, 96]),
  { color = 2, depth = 8, interlace = 0 } = {},
) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = color;
  header[12] = interlace;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    extra,
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND"),
  ]);
}
const png = makePNG();
function replaceBytes(file, pos, bytes) {
  const copy = Buffer.from(file);
  Buffer.from(bytes).copy(copy, pos);
  return copy;
}
const script = Buffer.from("<script>alert(1)</script>");
const text = Buffer.alloc(524288 - png.length - 12, 65);
text.write("Note\0");
script.copy(text, 5);
const boundary = makePNG(1, 1, chunk("tEXt", text));
const withComment = Buffer.concat([
  jpg.subarray(0, 2),
  Buffer.from([255, 254, 0, script.length + 2]),
  script,
  jpg.subarray(2),
]);

test("avatar rejects damaged and mixed containers without replacing the previous avatar", async (t) => {
  const { client, base, db } = await fixture(t);
  const c = await client();
  await c.register();
  const upload = (bytes, mime) => uploadAvatar(c, bytes, mime);
  const path = (await upload(png, "image/png")).data.avatarUrl;
  const clean = Buffer.from(
    db.prepare("SELECT file FROM user_avatars").get().file,
  );
  assert.deepEqual(pngPixels(clean, 1, 1), Buffer.from([21, 32, 96, 255]));
  const frame = jpg.indexOf(Buffer.from([255, 192]));
  function shortened(input) {
    const bytes = Buffer.from(input.subarray(0, -8));
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.writeUInt32LE(bytes.length - 20, 16);
    return bytes;
  }
  const extended = Buffer.concat([webp, Buffer.from("EXIF\x00\x00\x00\x00")]);
  extended.writeUInt32LE(extended.length - 8, 4);
  for (const [type, cases] of [
    [
      "image/png",
      [
        png.subarray(0, 8),
        png.subarray(0, -1),
        replaceBytes(png, 44, [png[44] ^ 1]),
        Buffer.concat([png, script]),
        makePNG(4097),
        makePNG(4096, 4096),
        makePNG(1, 1, undefined, Buffer.from([0])),
        makePNG(1, 1, chunk("acTL")),
        Buffer.concat([boundary, Buffer.alloc(1)]),
      ],
    ],
    [
      "image/jpeg",
      [
        jpg.subarray(0, 3),
        jpg.subarray(0, -1),
        Buffer.concat([jpg, script]),
        replaceBytes(jpg, frame + 5, [0x10, 1]),
        Buffer.concat([jpg.subarray(0, -5), jpg.subarray(-2)]),
        Buffer.from("ffd8ffda0002ffd9", "hex"),
      ],
    ],
    [
      "image/webp",
      [
        webp.subarray(0, -1),
        shortened(webp),
        shortened(lossless),
        Buffer.from("RIFF....WEBP"),
        replaceBytes(webp, 12, "VP8X"),
        replaceBytes(webp, 23, [0]),
        replaceBytes(webp, 26, [1, 16]),
        replaceBytes(lossless, 20, [0]),
        extended,
        Buffer.concat([lossless, script]),
      ],
    ],
  ]) {
    for (const bytes of cases) {
      db.exec("DELETE FROM rates WHERE key LIKE 'avatar:%'");
      assert.equal(
        (await upload(bytes, type)).status,
        400,
        type + " " + bytes.length,
      );
      assert.equal((await c.boot()).viewer.avatarUrl, path);
      assert.deepEqual(
        Buffer.from(await (await fetch(base + path)).arrayBuffer()),
        clean,
      );
    }
  }
  const legacy = base + insertLegacy(db, boundary, "image/png");
  const sanitized = await fetch(legacy);
  assert.equal(sanitized.status, 200);
  assert.deepEqual(Buffer.from(await sanitized.arrayBuffer()), clean);
  // A pre-upgrade row must not bypass the stricter download check.
  db.prepare("UPDATE user_avatars SET file=?,size=?").run(
    Buffer.concat([png, script]),
    png.length + script.length,
  );
  assert.equal((await fetch(base + path)).status, 404);
});

test("avatar integrity, MIME, 512 KiB boundary, security headers, immutable caching, replacement, deletion and ranking", async (t) => {
  const { client, base, db } = await fixture(t);
  const c = await client();
  await c.register();
  const order = (
    await c.call("/orders", {
      amount: 500000,
      note: "",
      requestKey: randomUUID(),
    })
  ).data;
  await c.call("/orders/" + order.id + "/demo-confirm", {});
  const upload = (bytes, mime) => uploadAvatar(c, bytes, mime);
  assert.equal(boundary.length, 524288);
  for (const [bytes, mime] of [
    ["<svg/>", "image/png"],
    ["<html>", "image/jpeg"],
    ["GIF89a", "image/webp"],
    [png, "image/jpeg"],
    [Buffer.concat([png, Buffer.alloc(524281)]), "image/png"],
  ]) {
    assert.equal((await upload(bytes, mime)).status, 400);
  }
  let previous;
  // Uploaded formats remain PNG/JPEG/WebP. The stored and served image is
  // always a new metadata-free PNG, including for legacy rows.
  for (const [bytes, mime, width, height, color] of [
    [boundary, "image/png", 1, 1, [21, 32, 96, 255]],
    [withComment, "image/jpeg", 2, 2, [116, 116, 116, 255]],
    [webp, "image/webp", 3, 2, [77, 9, 162, 255]],
    [lossless, "image/webp", 3, 2, [77, 9, 161, 255]],
  ]) {
    const result = await upload(bytes, mime);
    assert.equal(result.status, 200);
    const path = result.data.avatarUrl;
    assert.match(path, /^\/api\/avatars\/[a-f0-9]{32}$/);
    if (previous) assert.equal((await fetch(base + previous)).status, 404);
    previous = path;
    const file = await fetch(base + path);
    assert.equal(file.headers.get("content-type"), "image/png");
    assert.equal(
      file.headers.get("content-security-policy"),
      "default-src 'none'; sandbox",
    );
    assert.equal(file.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      file.headers.get("cache-control"),
      "public, max-age=604800, immutable",
    );
    assert.equal(file.headers.get("set-cookie"), null);
    const etag = file.headers.get("etag");
    assert.match(etag, /^"[0-9a-f]{32}"$/);
    const clean = Buffer.from(await file.arrayBuffer());
    assert.ok(!clean.includes(script));
    assert.deepEqual(
      pngPixels(clean, width, height),
      Buffer.alloc(width * height * 4, Buffer.from(color)),
    );
    assert.equal(
      (await fetch(base + path, { headers: { "if-none-match": etag } })).status,
      304,
    );
    assert.equal((await c.boot()).viewer.avatarUrl, path);
    assert.equal(db.prepare("SELECT count(*) n FROM user_avatars").get().n, 1);
    for (const sort of ["latest", "cumulative"]) {
      const rows = (await c.call("/ledger?kind=donation&sort=" + sort)).data
        .rows;
      assert.ok(rows.some((r) => r.avatarUrl === path && !r.anonymous));
    }
  }
  assert.equal((await fetch(base + "/api/avatars/not-valid")).status, 404);
  assert.equal((await c.call("/me/avatar", undefined, "DELETE")).status, 200);
  assert.equal((await c.boot()).viewer.avatarUrl, null);
  assert.equal((await fetch(base + previous)).status, 404);
  assert.equal(db.prepare("SELECT count(*) n FROM user_avatars").get().n, 0);
});

// Unconsumed entropy/frame data used to survive a successful decode. Compare
// the same image with and without a marker through storage and the actual GET.
for (const [label, source, mime, width, height, pixel] of [
  ["baseline JPEG", jpg, "image/jpeg", 2, 2, [116, 116, 116, 255]],
  ["progressive JPEG", progressive, "image/jpeg", 3, 2, [79, 8, 162, 255]],
  ["VP8 WebP", webp, "image/webp", 3, 2, [77, 9, 162, 255]],
  ["VP8L WebP", lossless, "image/webp", 3, 2, [77, 9, 161, 255]],
])
  test(
    "avatar strips 16 in-frame bytes from " +
      label +
      " on upload and legacy GET",
    async (t) => {
      const { client, base, db } = await fixture(t);
      const c = await client();
      await c.register();
      const marked = markFrame(source, mime);
      assert.equal(marked.length, source.length + 16);
      assert.ok(marked.includes(marker));
      const expected = Buffer.alloc(width * height * 4, Buffer.from(pixel));
      let control;
      for (const bytes of [source, marked]) {
        const result = await uploadAvatar(c, bytes, mime);
        assert.equal(result.status, 200);
        const path = result.data.avatarUrl;
        const row = db
          .prepare("SELECT * FROM user_avatars WHERE id=?")
          .get(path.split("/").at(-1));
        const stored = Buffer.from(row.file);
        assert.equal(row.mime, "image/png");
        assert.equal(row.size, stored.length);
        assert.equal(row.etag, etagFor(stored));
        assert.ok(!stored.includes(marker));
        assert.deepEqual(pngPixels(stored, width, height), expected);
        const response = await fetch(base + path);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("content-type"), "image/png");
        const body = Buffer.from(await response.arrayBuffer());
        assert.ok(!body.includes(marker));
        assert.deepEqual(body, stored);
        if (control) assert.deepEqual(body, control);
        else control = body;
      }
      const legacy = base + insertLegacy(db, marked, mime);
      const stale = '"' + etagFor(marked) + '"';
      const response = await fetch(legacy, {
        headers: { "if-none-match": stale },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/png");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(
        response.headers.get("content-security-policy"),
        "default-src 'none'; sandbox",
      );
      const tag = response.headers.get("etag");
      assert.equal(tag, '"' + etagFor(control) + '"');
      assert.notEqual(tag, stale);
      const body = Buffer.from(await response.arrayBuffer());
      assert.ok(!body.includes(marker));
      assert.deepEqual(body, control);
      assert.equal(
        (await fetch(legacy, { headers: { "if-none-match": tag } })).status,
        304,
      );
    },
  );

test("avatar validates unpacked palette indices, preserves old avatar and rejects invalid legacy rows", async (t) => {
  const { client, base, db } = await fixture(t);
  const c = await client();
  await c.register();
  const palette = Buffer.concat([
    chunk("PLTE", Buffer.from([21, 32, 96])),
    chunk("tRNS", Buffer.from([128])),
  ]);
  for (const depth of [1, 2, 4, 8]) {
    // Bits outside the only pixel are padding, not additional indices.
    const indexed = (value) =>
      makePNG(1, 1, palette, Buffer.from([0, value]), { color: 3, depth });
    const valid = indexed((1 << (8 - depth)) - 1),
      invalid = indexed(1 << (8 - depth));
    const result = await uploadAvatar(c, valid, "image/png");
    assert.equal(result.status, 200);
    const path = result.data.avatarUrl;
    const stored = Buffer.from(
      db.prepare("SELECT file FROM user_avatars").get().file,
    );
    assert.deepEqual(pngPixels(stored, 1, 1), Buffer.from([21, 32, 96, 128]));
    assert.equal((await uploadAvatar(c, invalid, "image/png")).status, 400);
    assert.equal((await c.boot()).viewer.avatarUrl, path);
    assert.deepEqual(
      Buffer.from(await (await fetch(base + path)).arrayBuffer()),
      stored,
    );
    const old = insertLegacy(db, invalid, "image/png");
    assert.equal((await fetch(base + old)).status, 404);
    const good = insertLegacy(db, valid, "image/png");
    assert.deepEqual(
      Buffer.from(await (await fetch(base + good)).arrayBuffer()),
      stored,
    );
  }
  // Index 2 appears only after reversing Sub (1 + 1), not in the input bytes.
  const two = chunk("PLTE", Buffer.from([0, 1, 2, 3, 4, 5]));
  const bad = makePNG(2, 1, two, Buffer.from([1, 1, 1]), { color: 3 });
  assert.equal((await uploadAvatar(c, bad, "image/png")).status, 400);
  assert.equal(
    (await fetch(base + insertLegacy(db, bad, "image/png"))).status,
    404,
  );
});

test("avatar PNG reverses all five byte filters and restarts prediction on Adam7 passes", () => {
  const grayPixels = (values) =>
    Buffer.from(values.flatMap((v) => [v, v, v, 255]));
  const filtered = makePNG(
    4,
    5,
    undefined,
    Buffer.from([
      0, 205, 26, 109, 70, 1, 84, 147, 217, 31, 2, 232, 102, 207, 188, 3, 30,
      118, 38, 218, 4, 70, 171, 205, 36,
    ]),
    { color: 0 },
  );
  assert.deepEqual(
    pngPixels(validateAvatar(filtered, "image/png"), 4, 5),
    grayPixels([
      205, 26, 109, 70, 84, 231, 192, 223, 60, 77, 143, 155, 60, 186, 202, 140,
      130, 101, 50, 86,
    ]),
  );
  // Passes 2 and 3 are empty. Pass 6 uses Up twice, including on its first row.
  const interlaced = makePNG(
    3,
    3,
    undefined,
    Buffer.from([2, 1, 2, 3, 1, 7, 2, 2, 2, 2, 6, 4, 4, 1, 1]),
    { color: 0, interlace: 1 },
  );
  assert.deepEqual(
    pngPixels(validateAvatar(interlaced, "image/png"), 3, 3),
    grayPixels([1, 2, 3, 4, 5, 6, 7, 8, 9]),
  );
  assert.equal(
    validateAvatar(
      makePNG(1, 1, undefined, Buffer.from([5, 1, 2, 3])),
      "image/png",
    ),
    null,
  );
});

test("avatar PNG retains packed grayscale, color keys, alpha and 16-bit precision", () => {
  const check = (w, color, depth, bytes, expected, key) => {
    const extra = key ? chunk("tRNS", Buffer.from(key)) : undefined;
    const raw = makePNG(w, 1, extra, Buffer.from(bytes), { color, depth });
    const clean = validateAvatar(raw, "image/png");
    assert.deepEqual(
      pngPixels(clean, w, 1, depth === 16 ? 16 : 8),
      Buffer.from(expected),
    );
  };
  check(
    4,
    0,
    2,
    [0, 0x1b],
    [0, 0, 0, 255, 85, 85, 85, 0, 170, 170, 170, 255, 255, 255, 255, 255],
    [0, 1],
  );
  check(
    2,
    2,
    8,
    [1, 10, 20, 30, 1, 1, 1],
    [10, 20, 30, 0, 11, 21, 31, 255],
    [0, 10, 0, 20, 0, 30],
  );
  check(1, 4, 8, [0, 76, 137], [76, 76, 76, 137]);
  check(1, 4, 16, [0, 4, 5, 6, 7], [4, 5, 4, 5, 4, 5, 6, 7]);
  check(
    1,
    6,
    16,
    [0, 12, 3, 45, 6, 78, 9, 100, 11],
    [12, 3, 45, 6, 78, 9, 100, 11],
  );
});

test("avatar preserves original size when possible, resizes only if a canonical PNG exceeds 512 KiB", () => {
  const w = 960,
    h = 480;
  const rows = Buffer.alloc((w + 1) * h);
  let seed = 8501;
  for (let y = 0; y < h; y++) {
    for (let x = 1; x <= w; x++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      rows[y * (w + 1) + x] = seed & 255;
    }
  }
  const noisy = makePNG(w, h, undefined, rows, { color: 0 });
  assert.ok(noisy.length < 524288);
  const resized = validateAvatar(noisy, "image/png");
  const pixels = pngPixels(resized, 256, 128);
  assert.deepEqual(
    pixels.subarray(0, 4),
    Buffer.from([rows[w + 3], rows[w + 3], rows[w + 3], 255]),
  );
  const flat = makePNG(w, h, undefined, Buffer.alloc(rows.length), {
    color: 0,
  });
  assert.equal(
    pngPixels(validateAvatar(flat, "image/png"), w, h).length,
    w * h * 4,
  );
  const small = makePNG(256, 256, undefined, Buffer.alloc(256 * 1025), {
    color: 6,
  });
  assert.deepEqual(
    pngPixels(validateAvatar(small, "image/png"), 256, 256),
    Buffer.alloc(256 * 256 * 4),
  );
});
