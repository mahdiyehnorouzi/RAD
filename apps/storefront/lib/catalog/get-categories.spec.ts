import assert from "node:assert/strict";
import { test, mock } from "node:test";
import type { PublicCategory } from "@rad/types";

mock.module("server-only", { defaultExport: undefined, namedExports: {} });

let fetchCalls = 0;
let nextResult: PublicCategory[] = [];

mock.module("@/lib/api", {
  namedExports: {
    fetchCategories: async () => {
      fetchCalls++;
      return nextResult;
    },
  },
});

const { getCategories, resetProcessCategoriesCache } =
  await import("./get-categories");

test("categories are fetched once per process-cache window, not per call", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  resetProcessCategoriesCache();
  fetchCalls = 0;
  nextResult = [
    {
      id: "c1",
      slug: "ceramics",
      name: { fa: "سفال", en: "Ceramics" },
      sortOrder: 0,
      children: [],
    },
  ];

  const first = await getCategories();
  assert.equal(fetchCalls, 1);
  assert.equal(first[0]?.slug, "ceramics");

  // Still within the 30s window: cached, no re-fetch.
  t.mock.timers.tick(10_000);
  await getCategories();
  assert.equal(fetchCalls, 1);

  // Past the window: re-fetches.
  t.mock.timers.tick(25_000);
  await getCategories();
  assert.equal(fetchCalls, 2);
});
