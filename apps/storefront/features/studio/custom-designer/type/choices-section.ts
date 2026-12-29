import { surfacePreferencesApply } from "../const/order-options";

export type ChoicesSectionId =
  | "category"
  | "size"
  | "color"
  | "finish"
  | "pattern"
  | "similarity"
  | "budget"
  | "timeline";

/**
 * The Choices sections actually shown to the customer, in reading order.
 * Finish and pattern appear only when they apply to the chosen artwork type.
 */
export function sectionOrder(
  hasReference: boolean,
  form = "",
): ChoicesSectionId[] {
  void hasReference;
  const sections: ChoicesSectionId[] = ["category", "color"];
  if (surfacePreferencesApply(form)) {
    sections.push("finish", "pattern");
  }
  sections.push("size", "budget", "timeline");
  return sections;
}
