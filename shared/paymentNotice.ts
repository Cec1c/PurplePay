export const paymentNoticeDefaults = {
  paymentNoticeTitle: "扫码前，请留意付款金额",
  paymentNoticeBody:
    "系统用分位尾差区分和追踪每笔订单，通常增加 0.01 元；同时有人付款时，尾差可能不同。请按二维码上方显示的金额付款，不要取整或自行修改。\n\n例如选择 50 元，订单可能要求支付 50.01 元。这一分钱也会全额计入你的支持金额。\n\n这样做是为了去掉抽水，同时获取到账回调，让众筹金额实时更新。每笔支持会记入账本，项目取用也会登记说明与凭证。",
};

export const paymentNoticeDelayMs = 3000;
