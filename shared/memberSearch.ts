type SearchableMember = {
  id: string;
  name: string;
  role: string;
  authType: string;
  disabled: boolean;
  email: string | null;
};
export function matchesMember(row: SearchableMember, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const masked = row.email?.replace(/^(.).*@/, "$1***@");
  return [
    row.name,
    row.id,
    row.email,
    masked,
    row.role,
    row.role === "admin" ? "管理员" : "成员",
    row.disabled ? "disabled 禁用" : "enabled 正常 启用",
    row.authType,
    row.authType === "local" ? "本站" : "论坛",
  ].some((value) => value?.toLowerCase().includes(q));
}
