"use client";

import { useState, type ReactNode } from "react";

/**
 * Tabs over pre-rendered panels (home "Available now near you": one panel of cards per area). Arrow keys move
 * between tabs (WAI-ARIA tabs pattern); the row scrolls sideways on phones.
 */
export function AreaTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: { id: string; label: string; panel: ReactNode }[];
}) {
  const [active, setActive] = useState(0);
  const pick = (i: number) => {
    const n = (i + tabs.length) % tabs.length;
    setActive(n);
    document.getElementById(`area-tab-${tabs[n]!.id}`)?.focus();
  };
  return (
    <div className="flex flex-col gap-6">
      <div
        role="tablist"
        aria-label={label}
        className="flex gap-2 overflow-x-auto [scrollbar-width:none]"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") pick(active + 1);
          if (e.key === "ArrowLeft") pick(active - 1);
        }}
      >
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            id={`area-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-controls={`area-panel-${tab.id}`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
            className={`flex h-11 shrink-0 items-center whitespace-nowrap rounded-chip border px-4 font-semibold ${
              i === active
                ? "border-ink bg-ink text-surface"
                : "border-line-input bg-surface text-ink hover:bg-surface-subtle"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab, i) => (
        <div
          key={tab.id}
          id={`area-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`area-tab-${tab.id}`}
          hidden={i !== active}
        >
          {tab.panel}
        </div>
      ))}
    </div>
  );
}
