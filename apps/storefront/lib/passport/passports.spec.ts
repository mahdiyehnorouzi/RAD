import assert from "node:assert/strict";
import { test } from "node:test";
import type { Artwork } from "@rad/types";
import { passportFromArtwork } from "./passports";

function artwork(overrides: Partial<Artwork> = {}): Artwork {
  return {
    id: "a1",
    radNumber: 7,
    slug: "test-work",
    title: { fa: "اثر", en: "Work" },
    artist: {
      id: "rad",
      name: { fa: "استودیو رَد", en: "RAD Studio" },
      kind: "rad",
      verified: true,
    },
    category: "ceramics",
    status: "available",
    price: 1000,
    currency: "IRT",
    usdPrice: 10,
    year: 2026,
    materials: {
      body: { fa: "سفال", en: "Clay" },
      surface: null,
      process: null,
    },
    dimensions: null,
    description: { fa: "", en: "" },
    story: { fa: "داستان واقعی", en: "Real story" },
    care: null,
    images: [{ src: "/final-1.webp", alt: "a", enAlt: "a" }],
    color: "#000",
    accent: "#fff",
    shape: "round",
    passport: null,
    difference: null,
    owner: null,
    ...overrides,
  } as unknown as Artwork;
}

test("an unrecorded construction diary stays empty, never a finished photo relabeled as a workshop photo", () => {
  const passport = passportFromArtwork(artwork());
  assert.deepEqual(passport?.construction, []);
});

test("a recorded construction diary passes through untouched", () => {
  const diary = [
    { src: "/diary-1.webp", note: { fa: "قدم اول", en: "First step" } },
  ];
  const passport = passportFromArtwork(
    artwork({ passport: { ...emptyRecord(), construction: diary } }),
  );
  assert.deepEqual(passport?.construction, diary);
});

test("unrecorded unexpected changes is omitted, not filled with a generic sentence", () => {
  const passport = passportFromArtwork(artwork());
  assert.equal(passport?.unexpectedChanges, undefined);
});

test("a recorded unexpected-changes note passes through untouched", () => {
  const note = { fa: "یک ترک کوچک ماند", en: "A small crack stayed" };
  const passport = passportFromArtwork(
    artwork({ passport: { ...emptyRecord(), unexpectedChanges: note } }),
  );
  assert.deepEqual(passport?.unexpectedChanges, note);
});

test("the hand and material before-RAD stages never reuse a finished-product photo or invent a caption", () => {
  const passport = passportFromArtwork(artwork());
  const hand = passport?.beforeRad.find((frame) => frame.id === "hand");
  const material = passport?.beforeRad.find((frame) => frame.id === "material");
  assert.equal(hand?.src, undefined);
  assert.equal(hand?.caption, undefined);
  assert.equal(material?.src, undefined);
  assert.equal(material?.caption, undefined);
});

test("the rad (final) before-RAD stage legitimately shows the finished photo and real title", () => {
  const passport = passportFromArtwork(artwork());
  const rad = passport?.beforeRad.find((frame) => frame.id === "rad");
  assert.equal(rad?.src, "/final-1.webp");
  assert.deepEqual(rad?.caption, { fa: "اثر", en: "Work" });
});

test("a recorded difference stage image and note are used for hand/material, not reused finished photos", () => {
  const passport = passportFromArtwork(
    artwork({
      difference: {
        permission: "hand",
        imaginedNote: { fa: "", en: "" },
        artistNotes: [
          { fa: "دست یک انحنا اضافه کرد", en: "The hand added a curve" },
        ],
        materialNotes: [],
        irregularity: { fa: "", en: "" },
        palette: {
          described: { color: "#1", accent: "#2" },
          imagined: { color: "#1", accent: "#2" },
          artist: { color: "#1", accent: "#2" },
          material: { color: "#1", accent: "#2" },
        },
        stageImages: { artist: "/process-hand.webp" },
      },
    }),
  );
  const hand = passport?.beforeRad.find((frame) => frame.id === "hand");
  assert.equal(hand?.src, "/process-hand.webp");
  assert.deepEqual(hand?.caption, {
    fa: "دست یک انحنا اضافه کرد",
    en: "The hand added a curve",
  });
});

test("a sold work with no editorial whereabouts states only the verified ownership transfer, not a specific delivery location", () => {
  const passport = passportFromArtwork(artwork({ status: "sold" }));
  assert.equal(passport?.owner.en, "The first keeper");
  assert.doesNotMatch(
    passport!.whereabouts.current.en,
    /home|arrived|delivered/i,
  );
  assert.doesNotMatch(
    passport!.whereabouts.trail.map((stop) => stop.note.en).join(" "),
    /home|arrived|delivered/i,
  );
});

function emptyRecord() {
  return {
    dateCreated: null,
    city: { fa: "تهران", en: "Tehran" },
    construction: [],
    unexpectedChanges: undefined,
    whereabouts: { current: { fa: "", en: "" }, trail: [] },
  };
}
