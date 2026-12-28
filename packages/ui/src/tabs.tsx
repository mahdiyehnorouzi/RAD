import * as React from "react";
import "./tabs.css";

export type TabItem<T extends string> = {
  id: T;
  label: string;
  panelId?: string;
};

export interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = "",
}: TabsProps<T>) {
  const listRef = React.useRef<HTMLDivElement>(null);

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const order = items.map((item) => item.id);
    const index = order.indexOf(value);
    const rtl =
      typeof document !== "undefined" &&
      document.documentElement.getAttribute("dir") === "rtl";
    let step = 0;
    if (event.key === "ArrowLeft") step = rtl ? 1 : -1;
    else if (event.key === "ArrowRight") step = rtl ? -1 : 1;
    else if (event.key === "Home") step = -index;
    else if (event.key === "End") step = order.length - 1 - index;
    else return;
    event.preventDefault();
    const next = order[(index + step + order.length) % order.length]!;
    onChange(next);
    listRef.current
      ?.querySelector<HTMLButtonElement>(`[data-tab-id="${next}"]`)
      ?.focus();
  }

  return (
    <div
      ref={listRef}
      className={`rad-tabs ${className}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => {
        const selected = item.id === value;
        const panelId = item.panelId ?? `panel-${item.id}`;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            data-tab-id={item.id}
            id={`tab-${item.id}`}
            className="rad-tabs-tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
