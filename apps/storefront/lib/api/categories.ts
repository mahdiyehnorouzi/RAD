import type { PublicCategory } from "@rad/types";
import { api } from "./client";

export async function fetchCategories(
  init?: Parameters<typeof api>[1],
): Promise<PublicCategory[]> {
  return api<PublicCategory[]>("/categories", init);
}
