"use client";

import { type JSX, type KeyboardEvent, useRef } from "react";

export interface ModalTabDefinition<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface ModalTabsProps<T extends string> {
  readonly tabs: readonly ModalTabDefinition<T>[];
  readonly activeTab: T;
  readonly onSelectTab: (tabId: T) => void;
  readonly ariaLabel: string;
  readonly idPrefix: string;
}

export function ModalTabs<T extends string>({
  tabs,
  activeTab,
  onSelectTab,
  ariaLabel,
  idPrefix,
}: ModalTabsProps<T>): JSX.Element {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const focusAndSelect = (index: number): void => {
    const target = tabs[index];
    if (!target) {
      return;
    }
    onSelectTab(target.id);
    buttonRefs.current[index]?.focus();
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ): void => {
    const count = tabs.length;
    if (count === 0) {
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusAndSelect((currentIndex + 1) % count);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusAndSelect((currentIndex - 1 + count) % count);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusAndSelect(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusAndSelect(count - 1);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex gap-1.5 overflow-x-auto border-b border-slate-200 bg-slate-50/80 px-5 pt-2.5"
    >
      {tabs.map((tab, index) => {
        const isSelected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            id={`${idPrefix}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={isSelected}
            aria-controls={`${idPrefix}-tabpanel-${tab.id}`}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelectTab(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`relative shrink-0 cursor-pointer rounded-t-xl px-3.5 py-2 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-slate-900 sm:text-[13px] ${
              isSelected
                ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/90"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
