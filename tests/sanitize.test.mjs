import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
test("sanitization checks nonignored untracked and staged files without printing their contents", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "purplepay-gate-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd });
  git("init", "-q");
  const scan = () =>
    spawnSync(process.execPath, [resolve("scripts/check-sanitization.mjs")], {
      cwd,
      encoding: "utf8",
    });
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  write(".env.example", "RESEND_API_KEY=\n");
  write(".gitignore", ".env\n");
  write(".env", "ignored");
  assert.equal(scan().status, 0);
  const token = "re_" + "x".repeat(24);
  write("note.md", token);
  const hit = scan();
  assert.equal(hit.status, 1);
  assert.ok(!hit.stderr.includes(token));
  git("add", "note.md");
  write("note.md", "clean");
  assert.equal(scan().status, 1);
  git("add", "note.md");
  assert.equal(scan().status, 0);
  write("track.m4a", "");
  write("private.pem", "");
  write("over.bin", Buffer.alloc(2097153));
  write("test.md", "\u963f\u62c9\u5fb7");
  assert.match(scan().stdout, /hits: 4/);
});

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), "purplepay-history-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "PurplePay Contributors",
    GIT_COMMITTER_NAME: "PurplePay Contributors",
    GIT_AUTHOR_EMAIL: "contributors@purplepay.invalid",
    GIT_COMMITTER_EMAIL: "contributors@purplepay.invalid",
  };
  const git = (...args) =>
    execFileSync("git", args, { cwd, env, windowsHide: true })
      .toString()
      .trim();
  git("init", "-q");
  const scan = (...args) =>
    spawnSync(
      process.execPath,
      [resolve("scripts/check-sanitization.mjs"), ...args],
      { cwd, encoding: "utf8", windowsHide: true },
    );
  const write = (name, value) => writeFileSync(join(cwd, name), value);
  const commit = (message) => {
    git("add", "-A");
    git("-c", "commit.gpgSign=false", "commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  return { git, scan, write, commit, env, cwd };
}
test("history gate covers deleted paths and blobs, message, author and committer without disclosing matches", (t) => {
  const { git, scan, write, commit, env } = repository(t);
  const contact = "person@" + "private.invalid";
  const token = "ghp_" + "a".repeat(36);
  const path = "notes-" + contact;
  env.GIT_AUTHOR_EMAIL = contact;
  env.GIT_COMMITTER_EMAIL = "second-" + contact;
  write(path, "hidden");
  write("old.md", token);
  const first = commit("previous\n\n" + contact);
  git("rm", "-q", path, "old.md");
  env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL =
    "contributors@purplepay.invalid";
  write("clean.md", "reader@mail.example.com reader@example.org 127.0.0.1");
  env.GIT_AUTHOR_NAME = "Unexpected Author";
  const second = commit("clean snapshot");
  const result = scan();
  assert.equal(result.status, 1);
  for (const rule of [
    first,
    second,
    "author",
    "committer",
    "[message]",
    "[redacted]",
    "token",
  ])
    assert.ok(result.stderr.includes(rule), rule);
  for (const secret of [token, contact, path])
    assert.ok(!(result.stderr + result.stdout).includes(secret));
});
test("gate allows examples and checks distribution, synthetic credentials, local paths and private networks", (t) => {
  const { cwd, scan, write, commit } = repository(t);
  write(".gitignore", "dist/\n");
  write(".env.example", "MAIL_FROM=reader@mail.example.org\nRESEND_API_KEY=\n");
  write(
    "sample.txt",
    "a@example.com u@purplepay.invalid localhost 127.0.0.1 [::1] 192.0.2.9",
  );
  commit("sample");
  assert.equal(scan().status, 0);
  assert.equal(scan("--dist").status, 1);
  mkdirSync(join(cwd, "dist"));
  write("dist/index.html", "ready");
  assert.equal(scan("--dist").status, 0);
  const secrets = [
    "contact@" + "private.invalid",
    "C:" + String.raw`\Users\sample\desk`,
    "D:" + String.raw`\work-dnf\internal`,
    "192.168." + "22.4",
    "AKIA" + "Z".repeat(16),
    "npm_" + "z".repeat(36),
    "PERPAY_API_SECRET=" + "r".repeat(43),
    "Bearer " + "a".repeat(24),
  ];
  secrets.forEach((s, i) => write("dist/file" + i, s));
  const result = scan("--dist");
  assert.equal(result.status, 1);
  assert.ok(result.stdout.includes("hits: " + secrets.length));
  for (const s of secrets) assert.ok(!result.stderr.includes(s));
});
