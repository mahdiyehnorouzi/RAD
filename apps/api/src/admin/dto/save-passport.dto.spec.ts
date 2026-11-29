import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ValidationPipe } from "@nestjs/common";
import { SaveProductDto } from "./save-product.dto";

// Same instance/config `main.ts` installs globally — see update-order.dto.spec.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});

const base = {
  slug: "croissant-handle-mug",
  name: "کج‌دسته",
  description: "x",
  category: "ceramics",
  price: 1,
  status: "available",
  artist: "استودیو رَد",
  images: [],
};

test("a Passport photo src accepts a full legacy_base64 data URI, not just a short URL", async () => {
  // 3000+ chars — would have failed the old @MaxLength(2048) on src.
  const longSrc = `data:image/webp;base64,${"A".repeat(3000)}`;
  const result = await pipe.transform(
    {
      ...base,
      passport: {
        construction: [{ src: longSrc, note: { fa: "a", en: "b" } }],
        beforeRad: [
          { id: "idea", src: longSrc, color: "#000", accent: "#fff" },
        ],
      },
    },
    { type: "body", metatype: SaveProductDto },
  );
  assert.equal(result.passport.construction[0].src, longSrc);
  assert.equal(result.passport.beforeRad[0].src, longSrc);
});

test("existing traits/inspiredBy/inspiredNote (lineage fields this PR doesn't edit) survive whitelist validation unchanged", async () => {
  const result = await pipe.transform(
    {
      ...base,
      passport: {
        traits: { worn: 0.7, quiet: 0.35 },
        inspiredBy: 17,
        inspiredNote: { fa: "a", en: "b" },
      },
    },
    { type: "body", metatype: SaveProductDto },
  );
  assert.deepEqual(result.passport.traits, { worn: 0.7, quiet: 0.35 });
  assert.equal(result.passport.inspiredBy, 17);
});
