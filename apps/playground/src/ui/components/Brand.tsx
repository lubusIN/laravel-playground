import React from "react";

/**
 * Authentic, official compact Laravel SVG mark.
 * Intrinsic viewBox 0 0 40 42 (preserving 40:42 aspect ratio).
 */
export function LaravelLogo({
  className = "h-[24px] w-[23px] text-[#EF3028]",
  ...props
}: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 42"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M17.2 5.633 8.6.855 0 5.633v26.51l16.2 9 16.2-9v-8.442l7.6-4.223V9.856l-8.6-4.777-8.6 4.777V18.3l-5.6 3.111V5.633ZM38 18.301l-5.6 3.11v-6.157l5.6-3.11V18.3Zm-1.06-7.856-5.54 3.078-5.54-3.079 5.54-3.078 5.54 3.079ZM24.8 18.3v-6.157l5.6 3.111v6.158L24.8 18.3Zm-1 1.732 5.54 3.078-13.14 7.302-5.54-3.078 13.14-7.3v-.002Zm-16.2 7.89 7.6 4.222V38.3L2 30.966V7.92l5.6 3.111v16.892ZM8.6 9.3 3.06 6.222 8.6 3.143l5.54 3.08L8.6 9.3Zm21.8 15.51-13.2 7.334V38.3l13.2-7.334v-6.156ZM9.6 11.034l5.6-3.11v14.6l-5.6 3.11v-14.6Z"
      />
    </svg>
  );
}

export interface PlaygroundBrandProps {
  variant?: "full" | "compact" | "icon";
  className?: string;
  logoClassName?: string;
}

/**
 * Standardized Laravel Playground branding component.
 * Features the authentic red Laravel SVG mark and restrained two-tone wordmark:
 * - "Laravel": #171717, Inter font, weight 600.
 * - "Playground": #6B6B6B, Inter font, weight 400.
 * Both words share the same font size and typographic baseline with natural spacing.
 */
export function PlaygroundBrand({
  variant = "full",
  className = "",
  logoClassName
}: PlaygroundBrandProps) {
  if (variant === "icon") {
    return <LaravelLogo className={logoClassName || "h-[24px] w-[23px] text-[#EF3028] shrink-0"} />;
  }

  const isCompact = variant === "compact";
  const defaultLogoClass = isCompact
    ? "h-[18px] w-[17px] text-[#EF3028] shrink-0"
    : "h-[24px] w-[23px] text-[#EF3028] shrink-0";
  const textClass = isCompact
    ? "text-[14px] tracking-tight leading-none select-none"
    : "text-[17px] tracking-tight leading-none select-none";
  const gapClass = isCompact ? "gap-2" : "gap-2.5";

  return (
    <div className={`flex items-center ${gapClass} ${className}`}>
      <LaravelLogo className={logoClassName || defaultLogoClass} />
      <span className={textClass}>
        <span className="font-semibold text-[#171717]">Laravel</span>{" "}
        <span className="font-normal text-[#6B6B6B]">Playground</span>
      </span>
    </div>
  );
}

