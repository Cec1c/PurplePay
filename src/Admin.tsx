import { normalizeFluidSettings } from "../shared/fluidSettings";
import { FluidControls } from "./FluidControls";
import {
  memo,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowDownToLine,
  Check,
  FileUp,
  LoaderCircle,
  Moon,
  Settings2,
  ShieldCheck,
  Snowflake,
  Scaling,
  Sun,
  FileText,
  Plane,
  QrCode,
  Link2,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { matchesMember } from "../shared/memberSearch";
import { ago, api, cents, money, staticDemo } from "./api";
import type { Bootstrap, MemberProfile, Pool, SkinId, VesselId } from "./types";
import { Avatar, ErrorMessage, Modal } from "./ui";
import { skins, vessels } from "./vessels";
import { Markdown } from "./Markdown";
import { paymentNoticeDefaults } from "../shared/paymentNotice";
import { SuspectedCreditsPanel } from "./SuspectedCredits";

const PreviewMarkdown = memo(Markdown);

export type AdminTab =
  | "reconcile"
  | "withdraw"
  | "settings"
  | "content"
  | "payment"
  | "easter"
  | "members";

export const ADMIN_TAB_META: Record<
  AdminTab,
  { label: string; title: string; code: string; desc: string }
> = {
  reconcile: {
    label: "款项匹配",
    title: "疑似款项匹配绑定",
    code: "CREDIT RECONCILIATION",
    desc: "人工核对待归属的支付宝流水，支持智能匹配待付订单、手动绑定站点用户，或转为独立匿名捐赠汇入资金池。",
  },
  withdraw: {
    label: "登记支出",
    title: "登记支出",
    code: "WITHDRAWAL",
    desc: "上传原始凭证并登记项目取用，提交后立即记入公开透明账本。",
  },
  settings: {
    label: "页面与项目",
    title: "页面与项目设置",
    code: "PROJECT SETTINGS",
    desc: "配置项目名称、首页主标题、公告横幅、本期目标金额，以及默认进入时的主题、容器与液体颜色。",
  },
  content: {
    label: "项目说明",
    title: "项目说明",
    code: "ABOUT MARKDOWN",
    desc: "编辑前台弹窗展示的项目说明与常见问题，支持标准 Markdown 语法。",
  },
  payment: {
    label: "付款说明",
    title: "付款说明",
    code: "PAYMENT NOTICE",
    desc: "配置展示付款二维码前必读的提示标题与正文内容。",
  },
  easter: {
    label: "飞行彩蛋",
    title: "飞行彩蛋",
    code: "FLIGHT EASTER EGG",
    desc: "管理前台隐藏音乐盒与轻量空战彩蛋的启用状态。",
  },
  members: {
    label: "成员权限",
    title: "成员与管理员权限",
    code: "ACCESS CONTROL",
    desc: "按昵称、邮箱、角色或状态查找成员，管理登录权限与项目管理员。",
  },
};

export function isAdminTab(value: string): value is AdminTab {
  return value in ADMIN_TAB_META;
}

export function AdminPanel({
  data,
  tab,
  onChanged,
  onWithdraw,
  onCompletedWithdraw,
  onDirtyChange,
  onPendingCountChange,
}: {
  data: Bootstrap;
  tab: AdminTab;
  onChanged: () => Promise<void>;
  onWithdraw: () => void;
  onCompletedWithdraw?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onPendingCountChange?: (count: number) => void;
}) {
  const [value, setValue] = useState(""),
    [title, setTitle] = useState(""),
    [description, setDescription] = useState(""),
    [category, setCategory] = useState("基础设施"),
    [file, setFile] = useState<File | null>(null);
  const [goal, setGoal] = useState(String(data.project.goal / 100)),
    [name, setName] = useState(data.project.name),
    [headline, setHeadline] = useState(data.project.title),
    [intro, setIntro] = useState(data.project.intro || ""),
    [notice, setNotice] = useState(data.project.notice || ""),
    [about, setAbout] = useState(data.project.about || ""),
    [skin, setSkin] = useState<SkinId>(data.project.skin),
    [defaultTheme, setDefaultTheme] = useState<"dark" | "light">(
      data.project.theme === "light" ? "light" : "dark",
    ),
    [defaultVessel, setDefaultVessel] = useState<VesselId | "auto">(
      data.project.vessel || "auto",
    );
  const [flightEnabled, setFlightEnabled] = useState(
    data.project.flightEnabled ?? false,
  );
  const previewText = useDeferredValue(about);
  const [preview, setPreview] = useState(false);
  const [paymentNoticeTitle, setPaymentNoticeTitle] = useState(
    data.project.paymentNoticeTitle ?? paymentNoticeDefaults.paymentNoticeTitle,
  );
  const [paymentNoticeBody, setPaymentNoticeBody] = useState(
    data.project.paymentNoticeBody ?? paymentNoticeDefaults.paymentNoticeBody,
  );
  const [fluid, setFluid] = useState(() =>
    normalizeFluidSettings(data.project),
  );
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [review, setReview] = useState(false),
    [success, setSuccess] = useState("");
  const [query, setQuery] = useState("");
  const [members, setMembers] = useState<MemberProfile[] | null>(null),
    [loadingMembers, setLoadingMembers] = useState(false),
    [memberInput, setMemberInput] = useState("");
  const requestKey = useRef(crypto.randomUUID());
  const revision = useRef(data.project.revision);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    setError("");
    setSuccess("");
    if (tab !== "withdraw") setReview(false);
  }, [tab]);

  useEffect(() => {
    if (dirty || revision.current === data.project.revision) return;
    revision.current = data.project.revision;
    setGoal(String(data.project.goal / 100));
    setName(data.project.name);
    setHeadline(data.project.title);
    setIntro(data.project.intro || "");
    setNotice(data.project.notice || "");
    setAbout(data.project.about || "");
    setSkin(data.project.skin);
    setDefaultTheme(data.project.theme === "light" ? "light" : "dark");
    setDefaultVessel(data.project.vessel || "auto");
    setFluid(normalizeFluidSettings(data.project));
    setFlightEnabled(data.project.flightEnabled ?? false);
    setPaymentNoticeTitle(
      data.project.paymentNoticeTitle ??
        paymentNoticeDefaults.paymentNoticeTitle,
    );
    setPaymentNoticeBody(
      data.project.paymentNoticeBody ?? paymentNoticeDefaults.paymentNoticeBody,
    );
  }, [data.project, dirty]);

  useEffect(() => {
    if (tab !== "members") return;
    let active = true;
    setLoadingMembers(true);
    setError("");
    api<{ rows: MemberProfile[] }>("/admin/members")
      .then((res) => {
        if (active) setMembers(res.rows);
      })
      .catch((e) => {
        if (active)
          setError(e instanceof Error ? e.message : "读取成员列表失败");
      })
      .finally(() => {
        if (active) setLoadingMembers(false);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  async function grantMember(target: string) {
    const trimmed = target.trim();
    const uid = /^(?:forum:)?(\d{1,18})$/.exec(trimmed)?.[1];
    if (!uid) {
      setError("请填写 1–18 位论坛数字 UID。");
      return;
    }
    if (!window.confirm("确认授予论坛 UID #" + uid + " 项目管理员权限？"))
      return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await api<{ rows: MemberProfile[] }>(
        "/admin/members",
        "POST",
        { target: "forum:" + uid },
      );
      setMembers(res.rows);
      setMemberInput("");
      setSuccess("已授予管理员权限");
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "授权失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function manageMember(
    member: MemberProfile,
    action: "role" | "status" | "kick",
  ) {
    const title =
      action === "kick"
        ? "踢下线"
        : action === "status"
          ? member.disabled
            ? "启用"
            : "禁用"
          : member.role === "admin"
            ? "撤销管理员"
            : "设为管理员";
    if (
      !window.confirm(
        `确认对「${member.name}」${member.uid ? "（论坛 UID #" + member.uid + "）" : ""}执行“${title}”？`,
      )
    )
      return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await api<{ rows: MemberProfile[] }>(
        "/admin/members/" + action,
        "POST",
        {
          id: member.id,
          role: member.role === "admin" ? "member" : "admin",
          disabled: !member.disabled,
        },
      );
      setMembers(res.rows);
      setSuccess("操作成功 · " + title);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "成员操作失败。");
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent, confirmed = false) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setSuccess("");
    if (tab === "withdraw" && !confirmed) {
      if (
        !Number.isSafeInteger(cents(value)) ||
        cents(value) < 100 ||
        cents(value) > data.balance
      ) {
        setError("请输入可用余额范围内的有效取用金额。");
        return;
      }
      if (!file || file.size > 5 * 1024 * 1024) {
        setError("请上传一个不超过 5 MB 的凭证文件。");
        return;
      }
      setReview(true);
      return;
    }
    setBusy(true);
    try {
      if (tab !== "withdraw") {
        const saved = await api<Pool>("/admin/project", "PATCH", {
          name,
          title: headline,
          goal: cents(goal),
          skin,
          theme: defaultTheme,
          vessel: defaultVessel,
          ...fluid,
          revision: revision.current,
          intro,
          notice,
          about,
          flightEnabled,
          paymentNoticeTitle,
          paymentNoticeBody,
        });
        revision.current = saved.project.revision;
        setDirty(false);
        if (tab === "settings") {
          localStorage.removeItem("purplepay.user.theme");
          localStorage.removeItem("purplepay.user.vessel");
          localStorage.removeItem("purplepay.skin");
          window.dispatchEvent(new Event("purplepay:appearance-reset"));
        }
        await onChanged();
        setSuccess("设置已保存并立即生效");
      } else {
        const form = new FormData();
        form.append("amount", String(cents(value)));
        form.append("title", title);
        form.append("description", description);
        form.append("category", category);
        form.append("requestKey", requestKey.current);
        form.append("receipt", file!);
        await api("/admin/withdrawals", "POST", form);
        requestKey.current = crypto.randomUUID();
        setValue("");
        setTitle("");
        setDescription("");
        setFile(null);
        setReview(false);
        setDirty(false);
        await onChanged();
        onWithdraw();
        setSuccess("支出已登记并同步至公开账本");
        onCompletedWithdraw?.();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  if (tab === "reconcile") {
    return (
      <SuspectedCreditsPanel
        onChanged={onChanged}
        onPendingCountChange={onPendingCountChange}
      />
    );
  }

  if (tab === "members") {
    return (
      <div className="admin-form admin-members">
        <label>
          搜索成员
          <input
            type="search"
            placeholder="昵称、邮箱、角色或状态"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {data.authMode !== "local" && (
          <form
            className="member-grant-form"
            onSubmit={(e) => {
              e.preventDefault();
              void grantMember(memberInput);
            }}
          >
            <label htmlFor="member-target">授权论坛用户为众筹管理员</label>
            <div className="member-grant-row">
              <input
                id="member-target"
                value={memberInput}
                onChange={(e) => setMemberInput(e.target.value)}
                maxLength={60}
                placeholder="输入论坛 UID，例如 12 或 forum:12"
              />
              <button
                type="submit"
                className="primary"
                disabled={busy || !memberInput.trim()}
              >
                {busy ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <UserPlus size={16} />
                )}
                添加管理员
              </button>
            </div>
            <p className="field-hint">
              请核对论坛的永久数字 UID。昵称只用于搜索。尚未登录的用户首次通过该
              UID 登录时权限生效。
            </p>
          </form>
        )}
        <ErrorMessage message={error} />
        {success && (
          <p className="success-message" role="status">
            <Check size={16} />
            {success}
          </p>
        )}
        {loadingMembers && !members ? (
          <div className="empty-state">
            <LoaderCircle className="spin" size={20} />
          </div>
        ) : (
          (["admin", "member"] as const).map((role) => {
            const rows = (members ?? []).filter(
              (m) => m.role === role && matchesMember(m, query),
            );
            return (
              <div key={role} className="member-section">
                <div className="member-section-header">
                  <strong>
                    {role === "admin" ? "当前管理员" : "站点成员"}
                  </strong>
                  <small>{rows.length} 人</small>
                </div>
                <div className="member-list">
                  {rows.map((m, i) => (
                    <div className="member-row" key={m.id}>
                      <div className="member-info">
                        <Avatar name={m.name} src={m.avatarUrl} index={i} />
                        <div>
                          <strong>
                            {m.name}
                            {m.self && (
                              <small className="entry-tag">当前账号</small>
                            )}
                            {m.envAdmin && (
                              <small className="entry-tag">环境变量</small>
                            )}
                            {m.disabled && (
                              <small className="entry-tag">已禁用</small>
                            )}
                            {m.pending && (
                              <small className="entry-tag">
                                此 UID 尚未登录
                              </small>
                            )}
                          </strong>
                          <p>
                            {m.email ||
                              (m.uid ? "论坛 UID #" + m.uid : "站点成员")}
                            {m.updated ? " · " + ago(m.updated) : ""}
                          </p>
                        </div>
                      </div>
                      {!m.self && (
                        <div className="member-tools">
                          {!m.envAdmin && (
                            <button
                              className="secondary member-action-btn"
                              disabled={busy}
                              onClick={() => void manageMember(m, "role")}
                            >
                              {m.role === "admin" ? "撤销管理员" : "设为管理员"}
                            </button>
                          )}
                          {m.authType === "local" &&
                            (!m.envAdmin || m.disabled) && (
                              <button
                                className="secondary member-action-btn"
                                disabled={busy}
                                onClick={() => void manageMember(m, "status")}
                              >
                                {m.disabled ? "启用" : "禁用"}
                              </button>
                            )}
                          {!m.pending && !m.disabled && (
                            <button
                              disabled={busy}
                              className="secondary member-action-btn"
                              onClick={() => void manageMember(m, "kick")}
                            >
                              踢下线
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {!rows.length && (
                    <p className="field-hint">暂无匹配的成员。</p>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  }

  const closeReview = () => {
    if (!busy) setReview(false);
  };

  const form = (
    <form
      onSubmit={submit}
      onChange={() => setDirty(true)}
      className="admin-form"
    >
      {tab === "settings" ? (
        <>
          <section className="admin-fields">
            <h2>项目与首页</h2>
            <div className="form-two">
              <label>
                项目名称
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={40}
                />
              </label>
              <label>
                本期目标（元）
                <input
                  inputMode="decimal"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  required
                />
              </label>
            </div>
            <label>
              首页主标题
              <input
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                required
                maxLength={50}
              />
            </label>
            <label>
              首页简介
              <input
                value={intro}
                onChange={(e) => setIntro(e.target.value)}
                maxLength={120}
                placeholder="可留空"
              />
            </label>
            <label>
              公告
              <textarea
                value={notice}
                onChange={(e) => setNotice(e.target.value)}
                maxLength={200}
                rows={2}
                placeholder="留空则隐藏"
              />
            </label>
          </section>
          <section className="default-appearance-settings">
            <div className="appearance-setting-head">
              <strong>默认进入外观</strong>
              <small>控制访客首次打开页面时的主题、容器与液体颜色</small>
            </div>
            <div className="appearance-setting-group">
              <span className="appearance-setting-label">默认页面主题</span>
              <div
                className="theme-picker"
                role="radiogroup"
                aria-label="默认页面主题"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={defaultTheme === "dark"}
                  className={defaultTheme === "dark" ? "active" : ""}
                  onClick={() => {
                    setDefaultTheme("dark");
                    setDirty(true);
                  }}
                >
                  <Moon size={15} />
                  <span>暗色主题</span>
                  <small>星夜玻璃</small>
                  {defaultTheme === "dark" && <Check size={14} />}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={defaultTheme === "light"}
                  className={defaultTheme === "light" ? "active" : ""}
                  onClick={() => {
                    setDefaultTheme("light");
                    setDirty(true);
                  }}
                >
                  <Sun size={15} />
                  <span>亮色主题</span>
                  <small>晨露微光</small>
                  {defaultTheme === "light" && <Check size={14} />}
                </button>
              </div>
            </div>
            <div className="appearance-setting-group">
              <span className="appearance-setting-label">默认展示容器</span>
              <div
                className="admin-vessel-picker"
                role="radiogroup"
                aria-label="默认展示容器"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={defaultVessel === "auto"}
                  className={defaultVessel === "auto" ? "active" : ""}
                  onClick={() => {
                    setDefaultVessel("auto");
                    setDirty(true);
                  }}
                >
                  <span className="admin-vessel-thumb is-auto">
                    <Scaling size={20} aria-hidden="true" />
                  </span>
                  <strong>随目标生长</strong>
                  <small>自动匹配容量</small>
                  {defaultVessel === "auto" && (
                    <i className="picker-check">
                      <Check size={12} />
                    </i>
                  )}
                </button>
                {vessels.map((v) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={defaultVessel === v.id}
                    className={defaultVessel === v.id ? "active" : ""}
                    key={v.id}
                    onClick={() => {
                      setDefaultVessel(v.id);
                      setDirty(true);
                    }}
                  >
                    <svg
                      className="admin-vessel-svg"
                      viewBox="0 0 500 520"
                      aria-hidden="true"
                    >
                      {v.supports?.map((d, i) => (
                        <path key={`support-${i}`} d={d.path} />
                      ))}
                      {v.backGlass?.map((d, i) => (
                        <path key={`back-${i}`} d={d.path} />
                      ))}
                      <path d={v.shell?.path || v.path} />
                      {v.frontGlass?.map((d, i) => (
                        <path key={`front-${i}`} d={d.path} />
                      ))}
                    </svg>
                    <strong>{v.name}</strong>
                    <small>
                      {v.id === "cola"
                        ? "经典曲线"
                        : v.id === "birdbath"
                          ? "小鸟作伴"
                          : v.id === "bowl"
                            ? "宽口收底"
                            : v.id === "coffee"
                              ? "温暖日常"
                              : "透光玻璃"}
                    </small>
                    {defaultVessel === v.id && (
                      <i className="picker-check">
                        <Check size={12} />
                      </i>
                    )}
                  </button>
                ))}
              </div>
            </div>
            <div className="appearance-setting-group">
              <span className="appearance-setting-label">默认液体颜色</span>
              <div
                className="skin-picker"
                role="radiogroup"
                aria-label="默认液体颜色"
              >
                {skins.map((item) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={skin === item.id}
                    className={skin === item.id ? "active" : ""}
                    key={item.id}
                    onClick={() => {
                      setSkin(item.id);
                      setDirty(true);
                    }}
                  >
                    <span
                      className={item.animated ? "skin-dot-spectrum" : ""}
                      style={{ background: item.color }}
                    />
                    {item.name}
                    {skin === item.id && <Check size={14} />}
                  </button>
                ))}
              </div>
            </div>
          </section>
          <FluidControls
            value={fluid}
            change={(next) => {
              setFluid(next);
              setDirty(true);
            }}
          />
        </>
      ) : tab === "content" ? (
        <div className="markdown-editor">
          <div className="editor-toolbar">
            <div
              className="segmented"
              role="group"
              aria-label="Markdown 编辑模式"
            >
              <button
                type="button"
                className={!preview ? "active" : ""}
                aria-pressed={!preview}
                onClick={() => setPreview(false)}
              >
                编辑
              </button>
              <button
                type="button"
                className={preview ? "active" : ""}
                aria-pressed={preview}
                onClick={() => setPreview(true)}
              >
                预览
              </button>
            </div>
            <small>{about.length.toLocaleString()} / 20,000</small>
          </div>
          <div className="editor-columns">
            {!preview && (
              <label>
                <span>项目说明 Markdown</span>
                <textarea
                  value={about}
                  onChange={(e) => setAbout(e.target.value)}
                  maxLength={20000}
                  rows={16}
                  placeholder={
                    "## 关于项目\n\n介绍用途、进展与联系方式。\n\n- 支持标题、列表、表格和链接"
                  }
                />
              </label>
            )}
            <section className="editor-preview">
              <h2>实时预览</h2>
              <PreviewMarkdown text={previewText || "尚未填写项目说明。"} />
            </section>
          </div>
          <p className="field-hint">
            支持 Markdown，留空则隐藏。预览和前台均不执行 HTML。
          </p>
        </div>
      ) : tab === "payment" ? (
        <div className="editor-columns">
          <section className="admin-fields">
            <h2>付款提示</h2>
            <p className="field-hint">
              付款码显示前必读，3 秒后可继续。关闭说明不会创建新订单。
            </p>
            <label>
              说明标题
              <input
                value={paymentNoticeTitle}
                onChange={(e) => setPaymentNoticeTitle(e.target.value)}
                required
                maxLength={60}
              />
            </label>
            <label>
              说明正文
              <textarea
                value={paymentNoticeBody}
                onChange={(e) => setPaymentNoticeBody(e.target.value)}
                required
                maxLength={2000}
                rows={9}
              />
            </label>
          </section>
          <section className="admin-fields">
            <h2>实时预览</h2>
            <div className="payment-reading-preview">
              <strong>{paymentNoticeTitle}</strong>
              <p className="payment-reading-body">{paymentNoticeBody}</p>
            </div>
          </section>
        </div>
      ) : tab === "easter" ? (
        <div className="egg-setting">
          <label className="egg-toggle">
            开启飞行彩蛋
            <input
              type="checkbox"
              role="switch"
              checked={flightEnabled}
              onChange={(e) => setFlightEnabled(e.target.checked)}
            />
          </label>
          <p>开启后可解锁音乐盒与轻量空战。默认关闭，触发后才加载。</p>
          <kbd>W + S + ↓</kbd>
          <p>
            在前台同时按住约 0.8 秒。Alt 切换鼠标绑定，Esc
            随时退出；减少动态效果时跳过翻转。
          </p>
        </div>
      ) : (
        <>
          <div className="available-balance">
            <span>池中可用</span>
            <strong>¥{money(data.balance)}</strong>
          </div>
          <div className="expense-fields">
            <section className="admin-fields">
              <h2>支出信息</h2>
              <div className="form-two">
                <label>
                  取用金额（元）
                  <input
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    inputMode="decimal"
                    required
                    placeholder="0.00"
                  />
                </label>
                <label>
                  用途分类
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    <option>基础设施</option>
                    <option>数据安全</option>
                    <option>项目维护</option>
                    <option>社区活动</option>
                    <option>其他支出</option>
                  </select>
                </label>
              </div>
              <label>
                用途标题
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  minLength={2}
                  maxLength={60}
                  placeholder="例如：十二月服务器续费"
                />
              </label>
              <label>
                取用说明
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                  minLength={5}
                  maxLength={1000}
                  rows={4}
                  placeholder="说明这笔资金用于什么、对应哪个账期。"
                />
              </label>
            </section>
            <section className="admin-fields">
              <h2>原始凭证</h2>
              <label className="upload-zone" data-filled={Boolean(file)}>
                {file ? <Check size={24} /> : <FileUp size={24} />}
                <strong>{file ? file.name : "选择一份取用凭证"}</strong>
                <small>PNG / JPG / PDF · 最大 5 MB</small>
                <input
                  key={requestKey.current}
                  type="file"
                  accept="image/png,image/jpeg,application/pdf"
                  aria-label="上传取用凭证"
                  required
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </label>
              <p className="field-hint">
                {staticDemo
                  ? "本浏览器内公开展示，请只上传虚构凭证。"
                  : "凭证仅登录成员可查看。请先遮盖图片中的敏感信息。"}
              </p>
            </section>
          </div>
        </>
      )}
      {!review && <ErrorMessage message={error} />}
      {success && (
        <p className="success-message" role="status">
          <Check size={16} />
          {success}
        </p>
      )}
      <div className="form-actions">
        <button className="primary" disabled={busy}>
          {busy ? (
            <LoaderCircle className="spin" size={17} />
          ) : tab !== "withdraw" ? (
            <Check size={17} />
          ) : (
            <Snowflake size={17} />
          )}{" "}
          {tab !== "withdraw"
            ? tab === "content"
              ? "保存项目说明"
              : tab === "easter"
                ? "保存彩蛋设置"
                : tab === "payment"
                  ? "保存付款说明"
                  : "保存项目设置"
            : "核对取用与凭证"}
        </button>
      </div>
    </form>
  );
  return (
    <>
      {form}
      {tab === "withdraw" && review && (
        <Modal title="确认支出" onClose={closeReview}>
          <form onSubmit={(event) => submit(event, true)}>
            <div className="withdraw-review">
              <strong>¥{money(cents(value))}</strong>
              <dl>
                <div>
                  <dt>取用用途</dt>
                  <dd>{title}</dd>
                </div>
                <div>
                  <dt>取用说明</dt>
                  <dd>{description}</dd>
                </div>
                <div>
                  <dt>所属分类</dt>
                  <dd>{category}</dd>
                </div>
                <div>
                  <dt>归档凭证</dt>
                  <dd>{file?.name}</dd>
                </div>
                <div>
                  <dt>取用后余额</dt>
                  <dd>¥{money(data.balance - cents(value))}</dd>
                </div>
              </dl>
              <p>
                {staticDemo
                  ? "提交后立即记入本地演示账本，凭证公开可见。"
                  : "提交后立即记入公开账本，登录成员可查看凭证。"}
              </p>
            </div>

            <ErrorMessage message={error} />
            <div className="form-actions">
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={closeReview}
              >
                返回修改
              </button>
              <button className="primary" disabled={busy}>
                {busy ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <Snowflake size={17} />
                )}
                确认取用并公示
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

export function Admin({
  data,
  onClose,
  onChanged,
  onWithdraw,
  initialTab = "withdraw",
}: {
  data: Bootstrap;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onWithdraw: () => void;
  initialTab?: AdminTab;
}) {
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [dirty, setDirty] = useState(false);
  const close = () => {
    if (!dirty || window.confirm("放弃未保存的修改？")) onClose();
  };
  return (
    <Modal title={ADMIN_TAB_META[tab].title} onClose={close} wide>
      <div className="segmented admin-tabs">
        {(
          [
            ["reconcile", "款项匹配", Link2],
            ["withdraw", "资金取用", ArrowDownToLine],
            ["settings", "项目设置", Settings2],
            ["content", "项目说明", FileText],
            ["payment", "付款说明", QrCode],
            ["easter", "飞行彩蛋", Plane],
            ["members", "成员权限", UsersRound],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            className={tab === key ? "active" : ""}
            onClick={() => setTab(key)}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>
      <AdminPanel
        data={data}
        tab={tab}
        onChanged={onChanged}
        onWithdraw={onWithdraw}
        onCompletedWithdraw={onClose}
        onDirtyChange={setDirty}
      />
    </Modal>
  );
}
