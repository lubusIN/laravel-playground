import React from "react";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "destructive" | "outline" | "neutral" | "ghost";
  size?: "sm" | "md" | "lg";
}

export const BUTTON_RADIUS_CLASS = "rounded-button";
export const BUTTON_RADIUS_TOKEN = "var(--button-radius, 8px)";

/**
 * Standardized button component throughout Laravel Playground.
 * Applies the shared 8px corner radius token (`rounded-button` / `var(--button-radius, 8px)`).
 */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className = "", variant = "secondary", size = "md", children, type = "button", ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`rounded-button ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
});

