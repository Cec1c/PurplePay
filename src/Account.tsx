import { useState, useEffect, type FormEvent } from "react";
import { ImagePlus, KeyRound, Mail, X } from "lucide-react";
import { api, ApiError, staticDemo, setCsrf } from "./api";
import { Avatar, ErrorMessage } from "./ui";
import type { Bootstrap, Profile } from "./types";
import "./account.css";

const tabs = { login: "登录", register: "邮箱注册", reset: "找回密码" };
type Flow = keyof typeof tabs;
const message = (error: unknown) =>
  error instanceof Error ? error.message : "操作失败，请稍后重试。";

export function LocalAuth({
  data,
  onLogin,
}: {
  data: Bootstrap;
  onLogin: () => Promise<void>;
}) {
  const [flow, setFlow] = useState<Flow>("login"),
    [email, setEmail] = useState(""),
    [challenge, setChallenge] = useState<{
      email: string;
      flow: Flow;
      challengeId: string;
    } | null>(null),
    [until, setUntil] = useState(0),
    [now, setNow] = useState(Date.now),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [hint, setHint] = useState("");
  const [mail, setMail] = useState("");
  const [code, setCode] = useState("");
  const wait = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    if (!wait) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [wait > 0, until]);
  const needsCode = flow !== "login";
  const address = email.trim().toLowerCase();
  const ready = challenge?.flow === flow && challenge.email === address;
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setHint("");
    try {
      await task();
    } catch (e) {
      setError(message(e));
      if (
        e instanceof ApiError &&
        e.status === 429 &&
        typeof e.data?.retryAfter === "number"
      ) {
        setNow(Date.now());
        setUntil(Date.now() + 1000 * e.data.retryAfter);
      }
    } finally {
      setBusy(false);
    }
  }
  function requestCode() {
    void run(async () => {
      if (!address) return;
      const response = await api<{
        challengeId: string;
        retryAfter: number;
        demoCode?: string;
      }>(
        flow === "reset" ? "/auth/password/reset-code" : "/auth/register/code",
        "POST",
        { email: address },
      );
      if (staticDemo) {
        setMail(response.demoCode ?? "");
        setCode("");
      }
      setChallenge({ flow, email: address, challengeId: response.challengeId });
      setNow(Date.now());
      setUntil(Date.now() + response.retryAfter * 1000);
      setHint(
        staticDemo
          ? "演示验证码 10 分钟内有效，不会发送真实邮件。"
          : (flow === "reset"
              ? "若邮箱已注册，验证码将发送到该邮箱。"
              : "验证码已发送。") + "请在当前网络下于 10 分钟内完成验证。",
      );
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      await api(
        flow === "reset" ? "/auth/password/reset" : "/auth/" + flow,
        "POST",
        {
          ...fields,
          email: address,
          challengeId: needsCode ? challenge?.challengeId : undefined,
        },
      );
      if (flow === "reset") {
        setFlow("login");
        setChallenge(null);
        setHint("密码已重置，请使用新密码登录。");
      } else await onLogin();
    });
  }
  return (
    <section className="local-auth">
      {staticDemo && needsCode && ready && mail && (
        <aside className="demo-inbox" role="status">
          <header>
            <Mail size={16} />
            模拟邮件 · {flow === "reset" ? "重置密码" : "邮箱注册"}
          </header>
          <p>{address}</p>
          <div>
            <strong>{mail}</strong>
            <button
              className="secondary"
              type="button"
              onClick={() => {
                setCode(mail);
                setMail("");
              }}
            >
              一键填入
            </button>
          </div>
        </aside>
      )}
      <div className="segmented">
        {(Object.keys(tabs) as Flow[])
          .filter((key) => key !== "register" || data.allowRegistration)
          .map((key) => (
            <button
              key={key}
              aria-pressed={flow === key}
              className={flow === key ? "active" : ""}
              disabled={busy}
              onClick={() => {
                setFlow(key);
                setCode("");
                setMail("");
                setError("");
                setHint("");
              }}
            >
              {tabs[key]}
            </button>
          ))}
      </div>
      <form className="admin-form" onSubmit={submit} key={flow}>
        <label>
          邮箱
          <input
            type="email"
            autoComplete="email"
            name="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            maxLength={254}
            required
            disabled={busy}
          />
        </label>
        {flow === "register" && (
          <label>
            昵称
            <input
              name="name"
              autoComplete="nickname"
              maxLength={32}
              placeholder="在支持榜上展示的名字"
              required
            />
          </label>
        )}
        {needsCode && (
          <>
            <label>
              验证码
              <span className="code-row">
                <input
                  name="code"
                  {...(staticDemo
                    ? {
                        value: code,
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                          setCode(e.target.value),
                      }
                    : {})}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="6 位数字"
                  required
                />
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || !address || !data.mailReady || wait > 0}
                  onClick={requestCode}
                >
                  <Mail size={15} />
                  {wait ? wait + " 秒" : "发送验证码"}
                </button>
              </span>
            </label>
            {!data.mailReady && (
              <p className="field-hint">
                邮箱发信未就绪，请联系管理员配置发信服务。
              </p>
            )}
          </>
        )}
        <label>
          {flow === "reset" ? "新密码" : "密码"}
          <input
            name="password"
            type="password"
            minLength={8}
            maxLength={128}
            autoComplete={needsCode ? "new-password" : "current-password"}
            placeholder="8–128 个字符"
            required
          />
        </label>
        {hint && (
          <p role="status" className="field-hint">
            {hint}
          </p>
        )}
        <ErrorMessage message={error} />
        <button className="primary" disabled={busy || (needsCode && !ready)}>
          {busy
            ? "处理中…"
            : flow === "reset"
              ? "重置密码"
              : flow === "register"
                ? "注册并登录"
                : "登录"}
        </button>
      </form>
    </section>
  );
}

export function ProfileEditor({
  onChanged,
}: {
  onChanged: () => Promise<void>;
}) {
  const [profile, setProfile] = useState<Profile>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [hint, setHint] = useState("");
  const [file, setFile] = useState<File>(),
    [preview, setPreview] = useState("");
  useEffect(() => {
    let active = true;
    api<Profile>("/me/profile")
      .then((p) => {
        if (active) setProfile(p);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    setPreview("");
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPreview(String(reader.result));
    reader.readAsDataURL(file);
    return () => reader.abort();
  }, [file]);
  async function update(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError("");
    setHint("");
    try {
      if (path === "password") {
        const result = await api<{ csrf?: string }>(
          "/me/password",
          method,
          body,
        );
        if (result.csrf) setCsrf(result.csrf);
        await onChanged();
        setHint("密码已修改，其他设备已退出登录。");
      } else {
        const result = await api<Profile>("/me/" + path, method, body);
        setProfile(result);
        if (path === "avatar") setFile(undefined);
        await onChanged();
        setHint("资料已更新。");
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (!profile) return <ErrorMessage message={error} />;
  return (
    <section className="profile-editor">
      <p className="field-hint">{profile.email}</p>
      <div className="profile-photo">
        <Avatar name={profile.name} src={preview || profile.avatarUrl} />
        <div>
          <label className="text-button">
            <ImagePlus size={16} />
            选择头像
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={busy}
              onChange={(e) => {
                const image = e.target.files?.[0];
                e.target.value = "";
                if (!image) return;
                setHint("");
                setError("");
                setFile(undefined);
                if (
                  !["image/png", "image/jpeg", "image/webp"].includes(
                    image.type,
                  ) ||
                  image.size > 524288 ||
                  !image.size
                ) {
                  setError("请使用不超过 512 KB 的 PNG、JPEG 或 WebP 图片。");
                  return;
                }
                setFile(image);
              }}
            />
          </label>
          {file ? (
            <>
              <button
                className="text-button"
                disabled={busy || !preview}
                onClick={() => {
                  const form = new FormData();
                  form.set("avatar", file);
                  void update("avatar", "POST", form);
                }}
              >
                上传头像
              </button>
              <button
                className="text-button"
                aria-label="取消预览"
                disabled={busy}
                onClick={() => setFile(undefined)}
              >
                <X size={16} />
              </button>
            </>
          ) : (
            profile.avatarUrl && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void update("avatar", "DELETE")}
              >
                移除头像
              </button>
            )
          )}
          <p className="field-hint">PNG、JPEG 或 WebP · 最大 512 KB</p>
        </div>
      </div>
      <form
        className="admin-form"
        onSubmit={(e) => {
          e.preventDefault();
          void update(
            "profile",
            "PATCH",
            Object.fromEntries(new FormData(e.currentTarget)),
          );
        }}
      >
        <label>
          昵称
          <span className="code-row">
            <input
              name="name"
              defaultValue={profile.name}
              maxLength={32}
              required
            />
            <button className="secondary" disabled={busy}>
              保存昵称
            </button>
          </span>
        </label>
      </form>
      <details>
        <summary>
          <KeyRound size={14} /> 修改密码
        </summary>
        <form
          className="admin-form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            void update(
              "password",
              "POST",
              Object.fromEntries(new FormData(form)),
            );
            form.reset();
          }}
        >
          <label>
            原密码
            <input
              name="oldPassword"
              type="password"
              required
              autoComplete="current-password"
            />
          </label>
          <label>
            新密码
            <input
              name="newPassword"
              type="password"
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
            />
          </label>
          <button className="secondary" disabled={busy}>
            确认改密
          </button>
        </form>
      </details>
      <ErrorMessage message={error} />
      {hint && (
        <p className="success-message" role="status">
          {hint}
        </p>
      )}
    </section>
  );
}
