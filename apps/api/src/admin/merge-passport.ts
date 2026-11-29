/**
 * Shallow-merges an edited Passport patch onto the currently stored jsonb
 * value: every key the patch sets wins, every key it leaves out keeps
 * whatever the stored value already held — including a property outside
 * this feature's own DTO shape (a future field, or one seeded by hand)
 * that would otherwise be silently dropped by a full overwrite.
 */
export function mergePassport(
  current: unknown,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const base =
    current && typeof current === "object" && !Array.isArray(current)
      ? (current as Record<string, unknown>)
      : {};
  return { ...base, ...patch };
}
