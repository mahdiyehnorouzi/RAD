export type ChoicesSectionId =
  "category" | "size" | "color" | "similarity" | "budget" | "timeline";

/**
 * The Choices sections actually shown to the customer, in reading order.
 *
 * "size", "similarity" (reference fidelity) and "budget" are no longer
 * visible steps — the customer never sets them, and `CustomDesigner`'s
 * `buildBrief()` sends them empty rather than a guessed default. They stay
 * in `ChoicesSectionId` only because `ChoicesPhase`'s per-section content
 * maps are still typed as `Record<ChoicesSectionId, ...>`.
 */
export function sectionOrder(hasReference: boolean): ChoicesSectionId[] {
  void hasReference;
  return ["category", "color", "timeline"];
}
