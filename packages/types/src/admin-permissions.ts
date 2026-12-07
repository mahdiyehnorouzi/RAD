export const ADMIN_ROLES = [
  "owner",
  "manager",
  "editor",
  "viewer",
  "finance",
] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_PERMISSIONS = [
  "product.write",
  "product.delete",
  "order.write",
  "member.write",
  "content.write",
  "commission.read",
  "commission.write",
  "commission.assign",
  "commission.artist.manage",
  "commission.finance.review",
  "commission.finance.refund",
  "commission.finance.reconcile",
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export const ADMIN_ROLE_PERMISSIONS: Record<
  AdminRole,
  readonly AdminPermission[]
> = {
  owner: [
    "product.write",
    "product.delete",
    "order.write",
    "member.write",
    "content.write",
    "commission.read",
    "commission.write",
    "commission.assign",
    "commission.artist.manage",
    "commission.finance.review",
  ],
  manager: [
    "product.write",
    "order.write",
    "member.write",
    "content.write",
    "commission.read",
    "commission.write",
    "commission.assign",
    "commission.artist.manage",
  ],
  editor: ["product.write", "order.write", "content.write"],
  viewer: [],
  finance: [
    "commission.read",
    "commission.finance.review",
    "commission.finance.refund",
    "commission.finance.reconcile",
  ],
};
