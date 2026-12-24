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
      className="relative z-10 flex shrink-0 gap-1.5 overflow-x-auto bg-slate-50/90 px-4 pt-2.5 shadow-[inset_0_-1px_0_0_#e2e8f0] sm:px-5"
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
            className={`relative shrink-0 cursor-pointer rounded-t-xl px-3.5 py-2.5 text-xs leading-normal font-bold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-slate-900 sm:text-[13px] ${
              isSelected
                ? "z-10 border-x border-t border-slate-200 bg-white text-slate-900"
                : "border-x border-t border-transparent text-slate-600 hover:bg-slate-200/50 hover:text-slate-900"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
