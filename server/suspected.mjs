import { randomUUID } from "node:crypto";

export function detectNonQrHint(credit) {
  const memo = String(credit.memo || "").trim();
  const merchantNo = String(credit.merchant_order_no || "").trim();
  const other = String(credit.other_account || "").trim();
  if (/^LC\d{10,}/i.test(merchantNo)) {
    return {
      flagged: true,
      reason: memo
        ? `疑似非众筹收款流水（${memo}）`
        : "疑似理财或账户内部划转流水",
    };
  }
  if (/(?:转出到余额|余额宝|理财|基金|收益发放|提现退回|退款)/.test(memo)) {
    return { flagged: true, reason: `疑似非众筹收款流水（${memo}）` };
  }
  if (/(?:基金管理|网商银行|天弘基金)/.test(other)) {
    return { flagged: true, reason: `疑似机构/理财划转（${other}）` };
  }
  return { flagged: false, reason: null };
}

function isNearOrTypoAmount(payable, requested, actual) {
  if (actual <= 0) return false;
  if (Math.floor(actual / 100) === Math.floor(payable / 100)) return true;
  if (requested >= 500 && Math.abs(actual - payable) <= 99) return true;
  return false;
}

export function formatDeltaLabel(deltaSeconds) {
  const abs = Math.abs(deltaSeconds);
  const suffix = deltaSeconds >= 0 ? "下单后" : "下单前";
  if (abs < 60) return `${suffix} ${abs} 秒`;
  if (abs < 3600) {
    const mins = Math.floor(abs / 60);
    const secs = abs % 60;
    return secs ? `${suffix} ${mins} 分 ${secs} 秒` : `${suffix} ${mins} 分钟`;
  }
  const hours = (abs / 3600).toFixed(1).replace(/\.0$/, "");
  return `${suffix} ${hours} 小时`;
}

export function buildSuspectedCreditsView({
  rawCredits,
  unpaidOrders,
  forumUsers,
  ignoredMap,
}) {
  const profileById = new Map(forumUsers.map((u) => [u.id, u]));
  const items = rawCredits.map((credit) => {
    const occurredMs =
      typeof credit.occurred_at === "number"
        ? credit.occurred_at
        : new Date(credit.occurred_at).getTime();
    const ignoredInfo = ignoredMap.get(credit.ledger_entry_id) || null;
    const nonQrHint = detectNonQrHint(credit);
    const candidates = [];

    for (const order of unpaidOrders) {
      if (
        order.boundLedgerEntryId &&
        order.boundLedgerEntryId !== credit.ledger_entry_id
      )
        continue;
      if (
        typeof order.request_key === "string" &&
        order.request_key.startsWith("manual:") &&
        order.request_key !== `manual:${credit.ledger_entry_id}`
      )
        continue;
      const payable = order.snapshot?.payable_amount_cents || order.amount;
      const requested = order.amount;
      const deltaSeconds = Math.round((occurredMs - order.created) / 1000);
      const deltaMs = occurredMs - order.created;
      const profile = order.donor_id ? profileById.get(order.donor_id) : null;

      const directExc = (credit.exceptions || []).find(
        (exc) =>
          exc.order_id &&
          order.provider_id &&
          exc.order_id === order.provider_id,
      );

      let confidence = null;
      let matchType = null;
      let reason = null;
      let score = 0;

      if (directExc) {
        confidence = "high";
        matchType = "perpay_exception";
        score = 1000 - Math.min(200, Math.abs(deltaSeconds) / 60);
        reason =
          directExc.exception_type === "AMOUNT_MISMATCH"
            ? "PerPay 差额关联"
            : directExc.exception_type === "LATE_PAYMENT"
              ? "PerPay 延迟入账关联"
              : "PerPay 异常单关联";
      } else if (
        !nonQrHint.flagged &&
        deltaMs >= -120_000 &&
        deltaMs <= 45 * 60_000
      ) {
        if (
          credit.amount_cents === payable ||
          credit.amount_cents === requested
        ) {
          const tight = deltaMs >= -30_000 && deltaMs <= 15 * 60_000;
          confidence = tight ? "high" : "medium";
          matchType = "amount_window";
          score = (tight ? 850 : 650) - Math.abs(deltaSeconds) / 10;
          reason =
            credit.amount_cents === payable
              ? "应付金额与时间吻合"
              : "本金金额与时间吻合（漏付分位尾数）";
        } else if (
          deltaMs >= -30_000 &&
          deltaMs <= 15 * 60_000 &&
          isNearOrTypoAmount(payable, requested, credit.amount_cents)
        ) {
          confidence = "medium";
          matchType = "amount_typo";
          score =
            520 -
            Math.abs(deltaSeconds) / 10 -
            Math.abs(credit.amount_cents - payable) * 0.5;
          reason = "短时间内相近金额（疑似小数/尾数输错）";
        }
      }

      if (confidence) {
        const uid = /^(forum|local):/.test(order.donor_id)
          ? order.donor_id.slice(6)
          : null;
        candidates.push({
          orderId: order.id,
          providerOrderId: order.provider_id || null,
          donorId: order.donor_id || null,
          uid,
          donorName: profile?.name || order.name,
          avatarUrl: profile?.avatarUrl || null,
          isForumUser: Boolean(uid),
          requestedAmountCents: requested,
          payableAmountCents: payable,
          note: order.note || "",
          createdAt: order.created,
          deltaSeconds,
          deltaLabel: formatDeltaLabel(deltaSeconds),
          confidence,
          matchType,
          reason,
          score,
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    return {
      ledgerEntryId: credit.ledger_entry_id,
      amountCents: credit.amount_cents,
      currency: credit.currency || "CNY",
      state: credit.state || "UNALLOCATED",
      occurredAt: occurredMs,
      providerOrderNo: credit.provider_order_no || null,
      merchantOrderNo: credit.merchant_order_no || null,
      memo: credit.memo || "",
      otherAccount: credit.other_account || "",
      exceptions: (credit.exceptions || []).map((e) => ({
        exceptionId: e.exception_id,
        exceptionType: e.exception_type,
        orderId: e.order_id || null,
      })),
      ignored: Boolean(ignoredInfo),
      ignoredAt: ignoredInfo?.created || null,
      ignoredActor: ignoredInfo?.actor || null,
      ignoredNote: ignoredInfo?.note || "",
      nonQrHint,
      candidates,
      recommendedOrderId: null,
      recommendedMode: "anonymous",
    };
  });

  // Greedy 1-to-1 assignment so two pending credits never auto-preselect the same unpaid order.
  const pairs = [];
  items.forEach((item, idx) => {
    if (item.ignored) return;
    for (const cand of item.candidates) {
      pairs.push({ idx, cand });
    }
  });
  pairs.sort((a, b) => b.cand.score - a.cand.score);
  const usedCredits = new Set();
  const usedOrders = new Set();
  for (const { idx, cand } of pairs) {
    if (usedCredits.has(idx) || usedOrders.has(cand.orderId)) continue;
    usedCredits.add(idx);
    usedOrders.add(cand.orderId);
    items[idx].recommendedOrderId = cand.orderId;
    items[idx].recommendedMode = "order";
  }

  const selectableOrders = unpaidOrders
    .filter(
      (order) =>
        !order.boundLedgerEntryId &&
        !(
          typeof order.request_key === "string" &&
          order.request_key.startsWith("manual:")
        ),
    )
    .slice(0, 40)
    .map((order) => {
      const profile = order.donor_id ? profileById.get(order.donor_id) : null;
      const uid = /^(forum|local):/.test(order.donor_id)
        ? order.donor_id.slice(6)
        : null;
      return {
        orderId: order.id,
        donorId: order.donor_id || null,
        uid,
        donorName: profile?.name || order.name,
        avatarUrl: profile?.avatarUrl || null,
        isForumUser: Boolean(uid),
        requestedAmountCents: order.amount,
        payableAmountCents:
          order.snapshot?.payable_amount_cents || order.amount,
        note: order.note || "",
        createdAt: order.created,
      };
    });

  const pendingCount = items.filter((item) => !item.ignored).length;
  const ignoredCount = items.filter((item) => item.ignored).length;
  const autoMatchedCount = items.filter(
    (item) => !item.ignored && item.recommendedOrderId !== null,
  ).length;

  return {
    rows: items,
    selectableOrders,
    forumUsers,
    summary: {
      pendingCount,
      ignoredCount,
      autoMatchedCount,
    },
  };
}

export function createDemoSuspectedSeed(
  now = Date.now(),
  anonPrefix = "热心支持者——",
) {
  const order1ProviderId = "00000000-0000-4000-8000-000000000101";
  const order2ProviderId = "00000000-0000-4000-8000-000000000102";
  const order1Created = now - 24 * 60000;
  const order2Created = now - 46 * 60000;
  return {
    orders: [
      {
        id: randomUUID(),
        providerId: order1ProviderId,
        donorId: "forum:2",
        name: "月光下的旅人",
        amount: 5000,
        payable: 5001,
        note: "一起守护月亮井",
        created: order1Created,
      },
      {
        id: randomUUID(),
        providerId: order2ProviderId,
        donorId: null,
        name: anonPrefix + "000083882019442",
        amount: 5000,
        payable: 5006,
        note: "感谢大佬们开源",
        created: order2Created,
      },
    ],
    credits: [
      {
        ledger_entry_id: "00000000-0000-4000-8000-000000000201",
        amount_cents: 5000,
        currency: "CNY",
        state: "UNALLOCATED",
        occurred_at: new Date(order1Created + 32000).toISOString(),
        provider_order_no: "20261112200040011100980012345678",
        merchant_order_no: null,
        memo: "商品",
        other_account: "**旅(138******21)",
        exceptions: [
          {
            exception_id: "00000000-0000-4000-8000-000000000301",
            exception_type: "AMOUNT_MISMATCH",
            order_id: order1ProviderId,
          },
        ],
      },
      {
        ledger_entry_id: "00000000-0000-4000-8000-000000000202",
        amount_cents: 5060,
        currency: "CNY",
        state: "UNALLOCATED",
        occurred_at: new Date(order2Created + 40000).toISOString(),
        provider_order_no: "20261112200040011100980023456789",
        merchant_order_no: null,
        memo: "商品",
        other_account: "**客(159******86)",
        exceptions: [
          {
            exception_id: "00000000-0000-4000-8000-000000000302",
            exception_type: "UNMATCHED_CREDIT",
            order_id: null,
          },
        ],
      },
      {
        ledger_entry_id: "00000000-0000-4000-8000-000000000203",
        amount_cents: 8000,
        currency: "CNY",
        state: "UNALLOCATED",
        occurred_at: new Date(now - 95 * 60000).toISOString(),
        provider_order_no: "20261112200040011100980034567890",
        merchant_order_no: null,
        memo: "转账",
        other_account: "**风(186******09)",
        exceptions: [
          {
            exception_id: "00000000-0000-4000-8000-000000000303",
            exception_type: "UNMATCHED_CREDIT",
            order_id: null,
          },
        ],
      },
      {
        ledger_entry_id: "00000000-0000-4000-8000-000000000204",
        amount_cents: 95100,
        currency: "CNY",
        state: "UNALLOCATED",
        occurred_at: new Date(now - 140 * 60000).toISOString(),
        provider_order_no: "20261112200040011100980045678901",
        merchant_order_no: "LC202611120009182736",
        memo: "转出到余额",
        other_account: "天弘基金管理有限公司",
        exceptions: [],
      },
    ],
  };
}
