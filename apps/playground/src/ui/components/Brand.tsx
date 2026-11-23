import React from "react";

export interface PlaygroundLogoProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number;
}

/**
 * Pure Prompt (`>_`) application logo.
 * Minimal terminal prompt symbol with chevron and cursor in clean Heroicons outline style.
 * Designed to remain crisp and balanced across 14px, 16px, 18px, 20px, 24px, and 32px.
 */
export function PlaygroundLogo({
  className = "h-6 w-6 text-current shrink-0",
  strokeWidth = 2,
  size,
  width,
  height,
  ...props
}: PlaygroundLogoProps) {
  const finalWidth = size ?? width;
  const finalHeight = size ?? height;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      width={finalWidth}
      height={finalHeight}
      aria-hidden="true"
      {...props}
    >
      <path d="M4.5 7l6 5-6 5" />
      <path d="M13.5 17h6" />
    </svg>
  );
}

export interface PlaygroundBrandProps {
  variant?: "full" | "compact" | "icon";
  className?: string;
  logoClassName?: string;
}

/**
 * Standardized "Playground for Laravel" branding component.
 * Features the Pure Prompt (`>_`) monochrome icon and clean two-tone wordmark:
 * - "Playground": #171717 (Inter, weight 600)
 * - "for Laravel": #71717A (Inter, weight 400)
 */
export function PlaygroundBrand({
  variant = "full",
  className = "",
  logoClassName,
}: PlaygroundBrandProps) {
  if (variant === "icon") {
    return <PlaygroundLogo className={logoClassName || "h-6 w-6 text-[#171717] dark:text-[#F4F4F5] shrink-0"} />;
  }

  const isCompact = variant === "compact";
  const defaultLogoClass = isCompact
    ? "h-4.5 w-4.5 text-[#171717] shrink-0"
    : "h-5 w-5 text-[#171717] shrink-0";
  const textClass = isCompact
    ? "text-[14px] tracking-tight leading-none select-none"
    : "text-[17px] tracking-tight leading-none select-none";
  const gapClass = isCompact ? "gap-2" : "gap-2.5";

  return (
    <div className={`flex items-center ${gapClass} ${className}`}>
      <PlaygroundLogo className={logoClassName || defaultLogoClass} />
      <span className={textClass}>
        <span className="font-semibold text-[#171717]">Playground</span>{" "}
        <span className="font-normal text-[#71717A]">for Laravel</span>
      </span>
    </div>
  );
}
