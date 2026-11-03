import React from "react";

export interface ModalTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  as?: "h1" | "h2" | "h3" | "h4" | "div";
  children: React.ReactNode;
  className?: string;
}

export const MODAL_TITLE_CLASS =
  "font-sans text-[16px] font-semibold leading-[24px] text-[#171717] tracking-normal";

/**
 * Standardized modal heading component throughout Laravel Playground.
 * Required typography:
 * - Font family: Inter (var(--font-ui))
 * - Font size: 16px
 * - Font weight: 600
 * - Line height: 24px
 * - Letter spacing: normal
 * - Text color: #171717
 */
export function ModalTitle({
  as: Component = "h2",
  children,
  className = "",
  ...props
}: ModalTitleProps) {
  return (
    <Component
      className={`${MODAL_TITLE_CLASS} ${className}`.trim()}
      {...props}
    >
      {children}
    </Component>
  );
}

