// Amounts are integer cents; requested amount ignores PerPay matching cents.
export function psmChance(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 5000) return 0;
  return 0.04 + Math.min(1, (amount - 5000) / 45000) * 0.11;
}
export const psmHint =
  "5Yqg6YCf77yaVyDlh4/pgJ/vvJpTIOaKrOi1t+acuuWktO+8muKGkw==";
