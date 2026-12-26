/**
 * Date-only form values are parsed by JavaScript as midnight UTC. Rendering
 * that instant in a local timezone can show the previous calendar day. Store
 * date-only evidence at noon UTC so the calendar date remains stable across
 * common timezone offsets; timestamps that include a time keep their instant.
 */
export function parseCommissionTransferDate(
  value: string | undefined,
): Date | null {
  if (!value) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const parsed = dateOnly
    ? new Date(
        Date.UTC(
          Number(dateOnly[1]),
          Number(dateOnly[2]) - 1,
          Number(dateOnly[3]),
          12,
        ),
      )
    : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  if (dateOnly && parsed.toISOString().slice(0, 10) !== value) return null;
  return parsed;
}
