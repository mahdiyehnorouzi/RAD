/** Version 2 provider contract. Logical event keys remain stable for audit.
 * Only these 16 provider patterns can send; all other events are in-app only.
 * Body IDs are environment configuration, not part of the application code.
 */
export const SMS_PATTERN_KEYS = [
  "registered.customer",
  "registered.manager",
  "assigned",
  "message",
  "quote",
  "receipt.review",
  "receipt.rejected",
  "deposit.verified",
  "action",
  "delay",
  "settlement.requested",
  "settlement.verified",
  "dispatched",
  "handoff",
  "refund.completed",
  "completed",
] as const;

type Pattern = (typeof SMS_PATTERN_KEYS)[number];
const rules: Record<string, Partial<Record<string, Pattern>>> = {
  "commission.registered.customer": { customer: "registered.customer" },
  "commission.registered.customer.en": { customer: "registered.customer" },
  "commission.registered.manager": { manager: "registered.manager" },
  "commission.unassigned.manager": { manager: "registered.manager" },
  "commission.assigned.artist": { artist: "assigned" },
  "commission.reassigned.artist": { artist: "assigned" },
  "commission.message.customer": { customer: "message" },
  "commission.message.artist": { artist: "message" },
  "commission.quote.submitted": { customer: "quote" },
  "commission.receipt.submitted": { finance: "receipt.review" },
  "commission.receipt.rejected": { customer: "receipt.rejected" },
  "commission.receipt.approved": { customer: "deposit.verified" },
  "commission.deposit.verified": { customer: "deposit.verified" },
  "commission.deposit.verified.artist": { artist: "deposit.verified" },
  "commission.feedback.requested": { customer: "action" },
  "commission.amendment.requested": { customer: "action" },
  "commission.sla.reminder": { customer: "action", artist: "action" },
  "commission.delivery.reminder": { customer: "action" },
  "commission.delay.reported": { customer: "delay" },
  "commission.settlement.requested": { customer: "settlement.requested" },
  "commission.settlement.verified": { customer: "settlement.verified" },
  "commission.dispatched": { customer: "dispatched" },
  "commission.dispatched.untracked": { customer: "dispatched" },
  "commission.handoff": { customer: "handoff" },
  "commission.refund.completed": { customer: "refund.completed" },
  "commission.completed": { customer: "completed" },
};

export function smsPattern(key: string, role: string): Pattern | undefined {
  return Object.hasOwn(rules, key) && Object.hasOwn(rules[key], role)
    ? rules[key][role]
    : undefined;
}

export const SMS_PATTERN_VERSION = 2;

/** One order code, never a URL, free-form message or tracking number. */
export function validOrderCode(code: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(code);
}

export function configuredPatterns(raw: string | undefined) {
  try {
    const value = JSON.parse(raw ?? "") as Record<string, unknown> | null;
    if (!value || Array.isArray(value) || typeof value !== "object")
      return null;
    if (Object.keys(value).length !== SMS_PATTERN_KEYS.length) return null;
    const ids = SMS_PATTERN_KEYS.map((key) => value[key]);
    if (ids.some((id) => typeof id !== "string" || !/^[1-9]\d{0,14}$/.test(id)))
      return null;
    if (new Set(ids).size !== ids.length) return null;
    return value as Record<Pattern, string>;
  } catch {
    return null;
  }
}
