import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const limit = 2 * 1024 * 1024;
const fluidDemoPath = "docs/screenshots/fluid-demo.gif";
const fluidDemoLimit = 6 * 1024 * 1024;
const musicLimit = 16 * 1024 * 1024;
const rules = [
  [
    "private project",
    /m\x61nsus\.cc|\bl\x75ntan\b|\bw\x61ngguan\b|\b9\x30cn(sp)?\b|purple\x6fnline|purple\x6dagic|\u963f\u62c9\u5fb7|\bd\x6ef90\b/i,
  ],
  [
    "internal address",
    /\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168|169\.254)(?:\.\d{1,3}){2}\b|(?:^|[\s[/])(?:f[cd][\da-f]{2}|fe80):[\da-f:]*:/i,
  ],
  [
    "machine path",
    /(?:^|[^a-z0-9])(?:[a-z]:(?:\\+|\/(?!\/))[\w.-]{3,}|\/(?:opt\/purplepay|home\/[^/\s]+\/|Users\/[^/\s]+\/))/i,
  ],
  ["media id", /\bBV1[0-9A-Za-z]{9}\b/],
  [
    "token",
    /\b(?:re_|gh[pousr]_|github_pat_|npm_|xox[baprs]-|sk-(?:proj-)?|sk_live_|rk_live_)[A-Za-z0-9_-]{16,}/,
  ],
  ["cloud key", /\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{35})\b/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["JWT", /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  [
    "inline credential",
    /(?:^|[\s"'])(?:[a-z0-9]+_)*(?:api[_-]?key|access[_-]?key|secret|password|token|smtp_pass|admin_key)["']?[ \t]*[:=][ \t]*["'][A-Za-z0-9_+./=-]{16,}/im,
  ],
  [
    "configured secret",
    /^[ \t]*(?:export[ \t]+)?(?:[a-z0-9]+_)*(?:api[_-]?key|access[_-]?key|secret|password|token|smtp_pass|admin_key)[ \t]*[:=][ \t]*(?!env\.|process\.env\.)[a-z0-9_+./-]{12,}=*[ \t]*(?:#.*)?$/im,
  ],
  [
    "authorization",
    /\b(?:Bearer|Basic)\s+[a-zA-Z0-9+_.=-]{16,}|:\/\/[^\s/@:]+:[^\s/@]+@/i,
  ],
];
const restricted = [
  /\.(m4a|mp3|flac|wav|ogg|aac|opus|oga|wma|aiff?|sqlite3?|db|pem|key|env|p12|pfx)$/i,
  /(^|\/)\.env\.(?!example$)/i,
  /^deploy\/(enable-|perpay-admin|publish|prepare-config)/i,
  /^integrations\/purple\x6fnline\//i,
  /^(AGENTS\.md|docs\/(INFRASTRUCTURE\.md|PERPAY-SETUP\.md|QA.*\.md)|scripts\/export-forum-patch\.mjs)$/i,
];
// Only the public attribution addresses in the generated license file.
// CI also compares the complete texts to the installed locked packages.
const attributions = new Set([
  "be7fd75ee53208366abd8300c8b5898971a0ec22b7f3565121496322e46e1521", // dijkstrajs (Pages QR)
  "dc6a4beb8a9ce463571ebdeeb6649fb9f4f9190870e9156ac2501687f3145af3",
  "295dee0d3dbb93aac67e72ae4af40f728f050e5fd18417ad60d1ed19186ae03b",
  "9ecf70b12e323ab9e9e4c48cef72c2be17f5119ea92f88a0b2555bf959d3b889",
  "d7c7dcd6b212ad8eaa5aacef394e491daaa510680bf770245bf8065ed13e5908",
  "106a6c8669149a6395be25bbb8280adfc7252d58fb2de92d15a686a1e8a5f7dc",
]);
// Manually reviewed synthetic images. Review replacements before updating.
const screenshots = {
  [fluidDemoPath]:
    "aac99e83970a0197a3c1b5892274a9ff8459a86a6f85983c06ebb377f4d6709b",
  "docs/screenshots/01-hero-dark.png":
    "81876b47559b9c8020de26cc49473755d5a7f3efa75ad2b98b90e2aa26990db0",
  "docs/screenshots/02-hero-light.png":
    "4477ff1e85933dc87518d6bbcba97c4a7541dee59158b20884cb67428cd4c6a1",
  "docs/screenshots/03-demo-payment.png":
    "1c8e64b6fcb1ceafa1c92aaa5f1a4f259f686044494134e1445c802d2b9c8082",
  "docs/screenshots/04-auth-profile.png":
    "cd9e5e2e9e4a81492dafdf4afa3f8b3f3f9127ae9b7be702fbb3617c1a86b012",
  "docs/screenshots/05-admin-dashboard.png":
    "7b1f5fbb78008ed12f156e605a441afa9c87c8072f38404745216168bf862f9f",
  "docs/architecture/purplepay-architecture.png":
    "e2743c214b4d986c1906be68d2c6f9a552cc45590720864e6825851322341198",
  "docs/architecture/purplepay-architecture-technical.png":
    "4221dde9e38b7ce355e918a5c586ce236a0e659195dadbfcb126f6f014d34fdc",
};
// Reviewed built-in audio tracks under public/music/ and copied to dist/music/.
const reviewedMusic = {
  "my-blue-sky-home.m4a":
    "09c417df0cb52ffa86ceacf9c33aac9c65db305e721cf0b66e52534effa45bf6",
  "times-are-changing.m4a":
    "d4b78b4c8b634f8cdba1602daae6a3fd6a9084c37bc46d086849f285a4826955",
  "answer-in-the-question.m4a":
    "f6b243530c84c1fb20b60d5cb5f0180ac1b8b30e14c66a250245de626958f838",
  "hortus-regis-alti.m4a":
    "c38d23365398053647d7776f69baec7258eac116d06d7762bfb5d5b8f18515d1",
  "everflow.m4a":
    "89b39ec957c9668fe5b3a7d7a423b9065bc7611db374f192b93eb233538959f3",
};
function reviewedMusicHash(path) {
  const m = /^(?:public|dist)\/music\/([^/]+\.m4a)$/.exec(path);
  return m ? reviewedMusic[m[1]] : undefined;
}
function screenshotHash(path) {
  return screenshots[path];
}
function policy(path) {
  if (path === "tests/accounts.test.mjs") return "invalid mailboxes";
  if (["tests/http.test.mjs", "tests/cache-p0p1.test.mjs"].includes(path))
    return "fixture";
  if (path === "dist/THIRD_PARTY_LICENSES.txt") return "attributions";
  return "";
}
function inspect(value, scope = "") {
  if (scope === "fixture")
    value = value.replaceAll("test-session-secret-is-long-enough-12345", "");
  for (const [name, pattern] of rules) if (pattern.test(value)) return name;
  if (!value.includes("@")) return;
  for (const [address, domain] of value.matchAll(
    /[A-Za-z0-9_%+.!#$&'*/=?^~-]{1,64}@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
  )) {
    if (
      /^(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|purplepay\.invalid)$/i.test(
        domain,
      )
    )
      continue;
    if (
      scope === "invalid mailboxes" &&
      ["y@" + "z.org", "a@" + "-test.org"].includes(address)
    )
      continue;
    if (scope === "attributions" && attributions.has(hash(address))) continue;
    return "non-example email";
  }
}

let hits = 0,
  distCount = 0;
function report(source, path, rule) {
  hits++;
  console.error(source, JSON.stringify(path), rule);
}
function checkPath(source, path) {
  const rule = inspect(path);
  if (rule) report(source, "[redacted]", rule);
  else if (reviewedMusicHash(path)) return true;
  else if (restricted.some((pattern) => pattern.test(path)))
    report(source, "[redacted]", "restricted path");
  else return true;
  return false;
}
// Limit reads per path, then verify the reviewed content in verifyFile.
function withinLimit(source, path, size) {
  const max = reviewedMusicHash(path)
    ? musicLimit
    : path === fluidDemoPath
      ? fluidDemoLimit
      : limit;
  if (size <= max) return true;
  report(source, path, `over ${max / (1024 * 1024)} MiB`);
  return false;
}
function verifyFile(source, path, bytes, cache) {
  const expectedMusic = reviewedMusicHash(path);
  if (expectedMusic) {
    if (hash(bytes) !== expectedMusic)
      return report(source, path, "unreviewed audio");
    return;
  }
  if (
    (path.startsWith("docs/screenshots/") ||
      path.startsWith("docs/architecture/")) &&
    screenshotHash(path) !== hash(bytes)
  )
    return report(source, path, "unreviewed screenshot");
  const scope = policy(path);
  // A blob reused at another path must not inherit the first path's exceptions.
  if (!cache.has(scope))
    cache.set(scope, inspect(bytes.toString("utf8"), scope));
  const rule = cache.get(scope);
  if (rule) report(source, path, rule);
}
function disk(source, path) {
  if (!checkPath(source, path)) return;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat && source === "worktree") return;
  if (!stat?.isFile()) return report(source, path, "not a regular file");
  if (withinLimit(source, path, stat.size))
    verifyFile(source, path, readFileSync(path), new Map());
}
function scanDist(dir) {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
    throw new Error();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = dir + "/" + entry.name;
    if (entry.isDirectory()) scanDist(path);
    else {
      distCount++;
      disk("artifact", path);
    }
  }
}
function git(args, input) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}
const records = (...args) => git(args).toString().split("\0").filter(Boolean);
const blobs = new Map();
function collect(source, entries) {
  for (const entry of entries) {
    const tab = entry.indexOf("\t");
    if (tab < 0) throw new Error();
    const path = entry.slice(tab + 1);
    if (!checkPath(source, path)) continue;
    const [mode, kind, id] = entry.slice(0, tab).split(" ");
    if (!/^100(644|755)$/.test(mode)) {
      report(source, path, "not a regular file");
      continue;
    }
    const oid = source === "index" ? kind : id;
    if (!blobs.has(oid)) blobs.set(oid, []);
    blobs.get(oid).push({ source, path });
  }
}
// Batch Git reads to avoid a subprocess per blob. Check sizes before loading.
function scanBlobs() {
  const ids = [...blobs.keys()];
  if (!ids.length) return;
  const sizes = git(["cat-file", "--batch-check"], ids.join("\n") + "\n")
    .toString()
    .trim()
    .split("\n");
  let batch = [],
    size = 0;
  function flush() {
    if (!batch.length) return;
    const data = git(["cat-file", "--batch"], batch.join("\n") + "\n");
    let pos = 0;
    for (const id of batch) {
      const end = data.indexOf(10, pos);
      const [oid, type, length] = data.toString("ascii", pos, end).split(" ");
      if (oid !== id || type !== "blob") throw new Error();
      pos = end + 1;
      const bytes = data.subarray(pos, pos + Number(length)),
        cache = new Map();
      for (const { source, path } of blobs.get(id))
        verifyFile(source, path, bytes, cache);
      pos += bytes.length + 1;
    }
    if (pos !== data.length) throw new Error();
    batch = [];
    size = 0;
  }
  for (const [i, id] of ids.entries()) {
    const [oid, type, length] = sizes[i].split(" ");
    if (oid !== id || type !== "blob") throw new Error();
    const entries = blobs
      .get(id)
      .filter(({ source, path }) => withinLimit(source, path, Number(length)));
    if (!entries.length) continue;
    blobs.set(id, entries);
    if (size > 16 * 1024 * 1024) flush();
    batch.push(id);
    size += Number(length) + 128;
  }
  flush();
}
function run() {
  if (
    git(["rev-parse", "--is-shallow-repository"]).toString().trim() !== "false"
  )
    return report("history", "[git]", "shallow checkout");
  const paths = new Set(
    records("ls-files", "-z", "--cached", "--others", "--exclude-standard"),
  );
  for (const path of paths) disk("worktree", path);
  collect("index", records("ls-files", "-z", "--stage"));
  const fields = git([
    "log",
    "--all",
    "-z",
    "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B",
  ])
    .toString()
    .split("\0");
  if (fields.pop() !== "" || fields.length % 6) throw new Error();
  for (let i = 0; i < fields.length; i += 6) {
    const [commit, author, email, committer, contact, message] = fields.slice(
      i,
      i + 6,
    );
    for (const [key, name, mail] of [
      ["author", author, email],
      ["committer", committer, contact],
    ]) {
      if (name === "GitHub" && mail === "noreply@" + "github.com") continue;
      if (
        !name ||
        (mail.endsWith("@purplepay.invalid") &&
          (name !== "PurplePay Contributors" ||
            mail !== "contributors@purplepay.invalid")) ||
        inspect(name) ||
        !/^[^@\s]+@(?:purplepay\.invalid|example\.(?:com|net|org))$/i.test(
          mail,
        ) ||
        inspect(mail)
      )
        report(commit, "[identity]", key);
    }
    const rule = inspect(message);
    if (rule) report(commit, "[message]", rule);
    collect(commit, records("ls-tree", "-rz", commit));
  }
  scanBlobs();
  if (process.argv.includes("--dist") || existsSync("dist")) {
    scanDist("dist");
    if (!distCount) report("artifact", "dist", "empty");
  }
  console.log(
    "Worktree:",
    paths.size,
    "commits:",
    fields.length / 6,
    "unique Git blobs:",
    blobs.size,
    "artifacts:",
    distCount,
  );
}
try {
  run();
} catch {
  // Git, filesystem and decoder errors can include an untrusted path or body.
  report("scan", "[redacted]", "incomplete input");
}
console.log("Sanitization hits:", hits);
if (hits) process.exitCode = 1;
