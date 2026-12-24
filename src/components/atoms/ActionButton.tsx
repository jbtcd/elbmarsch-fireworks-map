import type { JSX, ReactNode } from "react";

export interface ActionButtonProps {
  readonly onClick: () => void;
  readonly ariaLabel: string;
  readonly title?: string;
  readonly children: ReactNode;
  readonly variant?: "surface" | "primary" | "ghost";
  readonly className?: string;
}

export function ActionButton({
  onClick,
  ariaLabel,
  title,
  children,
  variant = "surface",
  className = "",
}: ActionButtonProps): JSX.Element {
  const variantClasses =
    variant === "primary"
      ? "bg-slate-900 text-white hover:bg-slate-800 shadow-sm"
      : variant === "ghost"
        ? "bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        : "bg-white/95 text-slate-800 hover:bg-white shadow-md ring-1 ring-slate-900/10 backdrop-blur-md";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      title={title ?? ariaLabel}
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 active:scale-[0.98] ${variantClasses} ${className}`}
    >
      {children}
    </button>
  );
}
