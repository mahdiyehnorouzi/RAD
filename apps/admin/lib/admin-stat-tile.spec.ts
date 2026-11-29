import "./test-dom";
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { StatTile } from "../components/admin-stat-tile";
import { click, domDocument, elements, type DomNode } from "./test-dom";

test("StatTile renders Persian numbers, label and icon", () => {
  const html = renderToStaticMarkup(
    createElement(StatTile, {
      icon: createElement("i", null, "icon"),
      value: 1234,
      label: "آماده فروش",
    }),
  );
  assert.match(html, /class="stat-tile"/);
  assert.match(html, /۱٬۲۳۴/);
  assert.match(html, /آماده فروش/);
  assert.match(html, /icon/);
});

test("StatTile loading replaces its value with an accessible skeleton", () => {
  const html = renderToStaticMarkup(
    createElement(StatTile, {
      icon: createElement("i", null, "icon"),
      value: 1234,
      label: "آماده فروش",
      loading: true,
    }),
  );
  assert.match(html, /class="stat-skeleton"/);
  assert.match(html, /aria-hidden="true"/);
  assert.doesNotMatch(html, /۱٬۲۳۴/);
  assert.match(html, /آماده فروش/);
});

test("a selectable StatTile is a shared Button and keeps its pressed state", () => {
  const idle = renderToStaticMarkup(
    createElement(StatTile, {
      icon: createElement("i", null, "icon"),
      value: 2,
      label: "سفارش باز",
      onSelect: () => {},
    }),
  );
  assert.match(idle, /<button[^>]*class="[^"]*rad-button[^"]*stat-tile/);
  assert.match(idle, /type="button"/);
  assert.match(idle, /aria-pressed="false"/);
  assert.doesNotMatch(idle, /is-active/);

  const pressed = renderToStaticMarkup(
    createElement(StatTile, {
      icon: createElement("i", null, "icon"),
      value: 2,
      label: "سفارش باز",
      pressed: true,
      onSelect: () => {},
    }),
  );
  assert.match(pressed, /class="[^"]*stat-tile is-active/);
  assert.match(pressed, /aria-pressed="true"/);
});

test("selecting a StatTile calls onSelect once", async () => {
  const doc = domDocument();
  const host = doc.createElement("div");
  doc.body.appendChild(host);
  const root: Root = createRoot(host as unknown as Element);
  let clicks = 0;
  await act(async () => {
    root.render(
      createElement(StatTile, {
        icon: createElement("i", null, "icon"),
        value: 2,
        label: "سفارش باز",
        pressed: true,
        onSelect: () => {
          clicks += 1;
        },
      }),
    );
  });
  const button = elements(host, "button")[0];
  assert.ok(button);
  assert.match(button.className, /stat-tile/);
  assert.match(button.className, /is-active/);
  assert.equal(button.getAttribute("aria-pressed"), "true");
  click(button as DomNode);
  assert.equal(clicks, 1);
});
