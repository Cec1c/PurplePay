import type {
  Entry,
  Receipt,
  Order,
  Project,
  SuspectedCredit,
} from "../types.ts";
import { paymentNoticeDefaults } from "../../shared/paymentNotice.ts";

export const storageKey = "purplepay_static_demo_v1";
export const paymentTarget = "https://cec1c.github.io/PurplePay/#demo-pay";
export type User = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  disabled: boolean;
  avatarUrl: string | null;
  createdAt: number;
  updated: number;
  password?: string;
};
export type Donation = Entry & { donorId: string | null };
export type DemoOrder = Order & {
  owner: string;
  donorId: string | null;
  key: string;
};
export type DemoState = {
  project: Project;
  users: User[];
  donations: Donation[];
  receipts: Receipt[];
  orders: DemoOrder[];
  credits: SuspectedCredit[];
  sessions: Record<string, string>;
  challenges: Record<
    string,
    { id: string; email: string; code: string; flow: string; expires: number }
  >;
  updatedAt: number;
};

function sampleReceipt(title: string, amount: number, index: number) {
  // Only generated from the fixed labels below, never from user input.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="480" viewBox="0 0 900 480">
 <rect width="900" height="480" rx="20" fill="#f5f2ff"/><g font-family="sans-serif" fill="#2e253e">
 <text x="58" y="76" font-size="22" fill="#71549c" letter-spacing="3">PURPLEPAY   /   DEMO  0${index + 1}</text>
 <path d="M58 110H842 M58 365H842" stroke="#d8caeb" stroke-width="2"/>
 <text x="58" y="188" font-size="34">${title}</text><text x="58" y="305" font-size="74">¥ ${(amount / 100).toFixed(2)}</text>
 <text x="58" y="420" font-size="22" fill="#71549c">开源社区共建计划 · 合成凭证，仅供演示</text></g></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
export function seedData(now = Date.now()): DemoState {
  const hour = 3600000;
  const rows: [string, number, string, number][] = [
    ["月光下的旅人", 8050, "为下一次更新添一点光。", 0.05],
    ["林间来信", 16800, "愿每个人都能找到自己的小角落。", 1.4],
    ["云上书屋", 36000, "谢谢每一位认真写文档的人。", 19],
    ["青柠气泡", 12500, "请维护者们喝杯咖啡！", 39],
    ["北岸灯塔", 88800, "给社区续上一个月的星光。", 62],
    ["小满", 28800, "一起把想法做出来。", 83],
    ["橘子汽水", 50000, "喜欢这里，也想参与建设。", 100],
    ["拾光者", 66600, "祝开源计划顺利启航。", 135],
  ];
  const users: User[] = ["社区管理组", ...rows.map((r) => r[0])].map(
    (name, i) => ({
      id: "local:demo-" + i,
      name,
      email: `demo${i}@example.org`,
      role: i === 0 ? "admin" : "member",
      disabled: false,
      avatarUrl: null,
      createdAt: now - 200 * hour,
      updated: now - i * hour,
    }),
  );
  const donations: Donation[] = rows.map(([name, amount, note, age], i) => ({
    id: "gift-" + i,
    kind: "donation",
    name,
    amount,
    note,
    donorId: users[i + 1].id,
    anonymous: 0,
    reference: "gift-" + i,
    created: now - age * hour,
  }));
  const expenses: [string, number, string, string, number][] = [
    [
      "云服务器月度续费",
      21800,
      "基础设施",
      "社区主页和文档站点的计算与存储费用。",
      5,
    ],
    [
      "静态资源加速",
      10900,
      "网络服务",
      "为各地读者提供更快的图片和文档访问。",
      48,
    ],
    [
      "社区域名续费",
      6800,
      "域名服务",
      "延续社区主页与文档站点的域名注册。",
      110,
    ],
  ];
  const receipts: Receipt[] = expenses.map(
    ([title, amount, category, description, age], i) => ({
      id: "sample-0" + (i + 1),
      title,
      amount,
      description,
      category,
      actor: users[0].name,
      filename: "sample-" + i + ".svg",
      mime: "image/svg+xml",
      created: now - age * hour,
      fileUrl: sampleReceipt(title, amount, i),
    }),
  );
  const credits: SuspectedCredit[] = [5000, 12800].map((amountCents, i) => ({
    ledgerEntryId: "demo-transfer-" + i,
    amountCents,
    currency: "CNY",
    state: "UNMATCHED",
    occurredAt: now - (i + 1) * 0.25 * hour,
    providerOrderNo: null,
    merchantOrderNo: null,
    memo: i ? "社区捐赠 · 漏填备注" : "支持计划 · 付款时取整",
    otherAccount: "演示账户 0" + (i + 1),
    exceptions: [],
    ignored: false,
    ignoredAt: null,
    ignoredActor: null,
    ignoredNote: "",
    nonQrHint: { flagged: false, reason: null },
    candidates: [],
    recommendedOrderId: null,
    recommendedMode: "anonymous",
  }));
  const orders: DemoOrder[] = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      owner: users[2].id,
      donorId: users[2].id,
      key: "unmatched",
      name: users[2].name,
      amount: 5000,
      payable: 5001,
      received: 0,
      note: "支持计划",
      created: now - hour * 0.3,
      expires: now - hour * 0.1,
      status: "expired",
      qrUrl: null,
      checkoutUrl: null,
    },
  ];
  return {
    project: {
      name: "开源社区共建计划",
      title: "让冒险，继续发生。",
      intro: "每一份支持都流向社区的服务器、文档与日常维护。",
      goal: 500000,
      skin: "orchid",
      theme: "dark",
      vessel: "cup",
      flightEnabled: true,
      revision: 1,
      ...paymentNoticeDefaults,
    },
    users,
    donations,
    receipts,
    orders,
    credits,
    sessions: {},
    challenges: {},
    updatedAt: now,
  };
}
