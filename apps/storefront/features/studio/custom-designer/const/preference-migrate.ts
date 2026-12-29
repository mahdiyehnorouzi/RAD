import { LEGACY_SURFACE_TOKENS } from "./spark";
import {
  BUDGET_OPTIONS,
  FINISH_OPTIONS,
  LEGACY_BUDGET_IDS,
  PATTERN_OPTIONS,
  SIZE_OPTIONS,
} from "./order-options";

const FINISH_IDS = new Set<string>([
  ...FINISH_OPTIONS.map((option) => option.id),
  "matte",
  "gloss",
]);
const PATTERN_IDS = new Set<string>([
  ...PATTERN_OPTIONS.map((option) => option.id),
  "speckled",
  "textured",
]);

export function knownOption(value: unknown, options: Array<{ id: string }>) {
  return options.some((option) => option.id === value) ? String(value) : "";
}

/** Pull finish/pattern tokens out of a legacy mixed `colors` array. */
export function splitLegacyColorTokens(
  colors: string[],
  finish = "",
  pattern = "",
) {
  let nextFinish = knownOption(finish, FINISH_OPTIONS);
  let nextPattern = knownOption(pattern, PATTERN_OPTIONS);
  const nextColors: string[] = [];
  for (const value of colors) {
    if (FINISH_IDS.has(value) || value === "matte" || value === "gloss") {
      if (!nextFinish) nextFinish = value === "gloss" ? "gloss" : value;
      continue;
    }
    if (PATTERN_IDS.has(value)) {
      if (!nextPattern) nextPattern = value;
      continue;
    }
    if (LEGACY_SURFACE_TOKENS.some((token) => token.value === value)) continue;
    nextColors.push(value);
  }
  return { colors: nextColors, finish: nextFinish, pattern: nextPattern };
}

export function migrateBudgetId(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  if (BUDGET_OPTIONS.some((option) => option.id === value)) return value;
  return LEGACY_BUDGET_IDS[value] ?? "";
}

export function migrateSizeId(
  size: unknown,
  sizeIndex: unknown,
  length: string,
  width: string,
  height: string,
) {
  const known = knownOption(size, SIZE_OPTIONS);
  if (known) return known;
  if (length.trim() || width.trim() || height.trim()) return "custom";
  if (typeof sizeIndex !== "number") return "";
  if (sizeIndex <= 1) return "small";
  if (sizeIndex <= 2) return "medium";
  return "large";
}

export function legacyExactDimensions(
  customDimensions: unknown,
  length: string,
  width: string,
  height: string,
) {
  if (typeof customDimensions === "string" && customDimensions.trim())
    return customDimensions;
  return [length, width, height]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" × ");
}
