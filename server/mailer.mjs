import { DemoError as AppError } from "./perpay.mjs";

export function mailReady(mail) {
  if (!mail) return false;
  if (mail.provider === "console") return mail.demo === true;
  if (mail.provider === "webhook") {
    try {
      const url = new URL(mail.url);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        Boolean(mail.token)
      );
    } catch {
      return false;
    }
  }
  if (!mail.from || /[\r\n]/.test(mail.from)) return false;
  if (mail.provider === "smtp")
    return Boolean(mail.smtp.host && mail.smtp.user && mail.smtp.pass);
  return mail.provider === "resend" && Boolean(mail.key);
}

async function discard(body) {
  if (!body) return;
  // BYOB bounds each read even if the upstream streams a large error document.
  let reader;
  try {
    reader = body.getReader({ mode: "byob" });
  } catch {
    await body.cancel();
    return;
  }
  try {
    for (let left = 4096; left > 0;) {
      const { done, value } = await reader.read(new Uint8Array(left));
      if (done) return;
      left -= value.byteLength;
    }
  } finally {
    await reader.cancel();
  }
}
export async function sendVerificationMail(
  { to, code, purpose, challengeId, publicUrl, siteName = "PurplePay" },
  mail,
) {
  if (!mailReady(mail))
    throw new AppError(503, "邮箱发信未就绪，请联系管理员配置发信服务。");
  const label = purpose === "register" ? "注册" : "重置密码";
  const subject = siteName + " " + label + "验证码";
  const text = `你的 ${subject}是：${code}。\n\n有效期：10 分钟。请在申请验证码的网络下完成操作，请勿向他人提供验证码。\n${publicUrl}`;
  if (mail.provider === "console") {
    console.log(
      `[PurplePay Mail/Console] purpose=${purpose} challenge=${challengeId.slice(0, 8)} code=${code}`,
    );
    return;
  }
  const signal = AbortSignal.timeout(12000);
  let status;
  try {
    if (mail.provider === "smtp") {
      const { sendSmtp } = await import("./smtp.mjs");
      return await sendSmtp(mail, { to, subject, text }, signal);
    }
    const webhook = mail.provider === "webhook";
    const response = await fetch(
      webhook ? mail.url : "https://api.resend.com/emails",
      {
        method: "POST",
        signal,
        redirect: "error",
        headers: {
          Authorization: "Bearer " + (webhook ? mail.token : mail.key),
          "Content-Type": "application/json",
          "Idempotency-Key": purpose + "-" + challengeId,
        },
        body: JSON.stringify(
          webhook
            ? {
                to,
                subject,
                text,
                code,
                purpose,
                challengeId,
                expiresIn: 600,
                publicUrl,
              }
            : { from: mail.from, to: [to], subject, text },
        ),
      },
    );
    status = response.status;
    await discard(response.body);
    if (response.ok) return;
  } catch {
    status = undefined;
  }
  console.error(
    status ? `mail provider status ${status}` : "mail provider unavailable",
  );
  throw new AppError(502, "验证码发送失败，请稍后重试");
}
