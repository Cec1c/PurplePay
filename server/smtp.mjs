import net from "node:net";
import tls from "node:tls";
import { once } from "node:events";
import { normalizeEmail } from "./email.mjs";
const base64 = (value) => Buffer.from(value).toString("base64");

// Optional submission transport. Never transmit credentials on a plaintext socket.
export async function sendSmtp({ smtp, from }, { to, subject, text }, signal) {
  // Validate the envelope independently of configuration and HTTP input.
  if (
    [from, to, subject].some(
      (value) => typeof value !== "string" || /\p{Cc}/u.test(value),
    )
  )
    throw new Error("Invalid address");
  const sender = /^(?:[^<>,;@]*<([^<>]+)>|([^<>]+))$/.exec(from);
  const mailbox = sender?.[1] ?? sender?.[2];
  if (!mailbox || mailbox.trim() !== mailbox || to.trim() !== to)
    throw new Error("Invalid address");
  normalizeEmail(mailbox);
  normalizeEmail(to);
  const { host, port, secure, user, pass } = smtp;
  signal.throwIfAborted();
  let socket = net.connect({ host, port, signal });
  let chunks;
  const abort = () => socket.destroy();
  signal.addEventListener("abort", abort, { once: true });
  async function encrypt() {
    await chunks?.return();
    chunks = undefined;
    socket = tls.connect({
      socket,
      servername: host,
      signal,
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
      checkServerIdentity: tls.checkServerIdentity,
    });
    await once(socket, "secureConnect", { signal });
    if (!socket.authorized) throw new Error("SMTP certificate not trusted");
  }
  async function expect(command, code) {
    signal.throwIfAborted();
    chunks ??= socket.iterator({ destroyOnReturn: false });
    if (command) socket.write(command + "\r\n");
    // Count wire bytes across all continuation lines before buffering or decoding.
    const reply = Buffer.alloc(4096);
    let size = 0,
      start = 0,
      lines = 0;
    for (;;) {
      const { value, done } = await chunks.next();
      signal.throwIfAborted();
      if (done) throw new Error("SMTP closed");
      if (size + value.length > reply.length)
        throw new Error("SMTP reply too long");
      value.copy(reply, size);
      const end = size + value.length;
      for (; size < end; size++) {
        if (reply[size] !== 10) continue;
        if (
          ++lines > 100 ||
          size - start < 4 ||
          reply[size - 1] !== 13 ||
          reply.toString("latin1", start, start + 3) !== String(code)
        )
          throw new Error("SMTP reply");
        const separator = reply[start + 3];
        if (separator !== 45) {
          if ((separator !== 32 && size - start !== 4) || size + 1 !== end)
            throw new Error("SMTP reply");
          return;
        }
        start = size + 1;
      }
      if (size === reply.length) throw new Error("SMTP reply too long");
    }
  }
  try {
    await once(socket, "connect", { signal });
    if (secure) await encrypt();
    await expect("", 220);
    await expect("EHLO localhost", 250);
    if (!secure) {
      await expect("STARTTLS", 220);
      await encrypt();
      await expect("EHLO localhost", 250);
    }
    await expect("AUTH PLAIN " + base64("\0" + user + "\0" + pass), 235);
    await expect(`MAIL FROM:<${mailbox}>`, 250);
    await expect(`RCPT TO:<${to}>`, 250);
    await expect("DATA", 354);
    await expect(
      [
        "From: <" + mailbox + ">",
        "To: <" + to + ">",
        "Subject: =?UTF-8?B?" + base64(subject) + "?=",
        "Date: " + new Date().toUTCString(),
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: base64",
        "",
        ...base64(text).match(/.{1,76}/g),
        ".",
      ].join("\r\n"),
      250,
    );
    socket.end("QUIT\r\n");
  } finally {
    signal.removeEventListener("abort", abort);
    socket.destroy();
  }
}
