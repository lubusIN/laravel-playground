import React, { type SVGProps } from "react";

export interface PlaygroundLogoProps extends SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number;
}

/**
 * Runway / Slide (#01) application symbol for Playground for Laravel.
 *
 * Visual metaphor:
 * - One smooth, continuous Bézier curve rising from the lower-left to the upper-right,
 *   with short horizontal sections at both ends.
 * - One separate, short horizontal stroke positioned beneath the right side.
 * - Represents a playground, experimentation, takeoff runway, and running code in the browser.
 *
 * Geometry:
 * - viewBox: 0 0 48 48
 * - strokeWidth: 5.5
 * - strokeLinecap: round, strokeLinejoin: round
 * - Optically centered at (24, 24) with balanced negative space.
 */
export function PlaygroundLogo({
  className = "h-6 w-6 text-current shrink-0",
  strokeWidth = 5.5,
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
      viewBox="0 0 48 48"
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
      {/* Runway / Slide ascending Bézier curve */}
      <path d="M7 34 H12 C18 34 19 15 31 15 H40" />
      {/* Separate lower horizontal stroke beneath the right side */}
      <path d="M29 34 H40" />
    </svg>
  );
}

export type LogoVariant = "small" | "default" | "large";

export interface LogoProps {
  /**
   * Sizing variant for box, icon, and wordmark typography:
   * - 'small': 28px box, 20px icon, 14px primary text
   * - 'default': 36px box, 26px icon, 16px primary text
   * - 'large': 44px box, 32px icon, 18px primary text
   * @default 'large'
   */
  size?: LogoVariant;
  /**
   * Backwards-compatible variant prop:
   * Supports 'small' | 'default' | 'large' | 'full' | 'compact' | 'icon'
   */
  variant?: LogoVariant | "full" | "compact" | "icon";
  /**
   * Render icon container only without wordmark
   */
  iconOnly?: boolean;
  /**
   * Additional CSS classes for root container
   */
  className?: string;
  /**
   * Additional CSS classes for the icon box container
   */
  boxClassName?: string;
  /**
   * Additional CSS classes for the inner SVG icon
   */
  logoClassName?: string;
}

interface VariantConfig {
  boxClass: string;
  iconClass: string;
  strokeWidth: number;
  gapClass: string;
  primaryClass: string;
  secondaryClass: string;
  lineGapClass: string;
  borderRadius: string;
}

const VARIANT_CONFIGS: Record<LogoVariant, VariantConfig> = {
  small: {
    boxClass: "w-[28px] h-[28px]",
    iconClass: "w-[20px] h-[20px]",
    strokeWidth: 5.5,
    gapClass: "gap-2",
    primaryClass: "text-[14px] leading-[17px]",
    secondaryClass: "text-[11px] leading-[14px]",
    lineGapClass: "gap-[1.5px]",
    borderRadius: "6px",
  },
  default: {
    boxClass: "w-[36px] h-[36px]",
    iconClass: "w-[26px] h-[26px]",
    strokeWidth: 5.5,
    gapClass: "gap-2.5",
    primaryClass: "text-[16px] leading-[20px]",
    secondaryClass: "text-[13px] leading-[16px]",
    lineGapClass: "gap-[2px]",
    borderRadius: "8px",
  },
  large: {
    boxClass: "w-[44px] h-[44px]",
    iconClass: "w-[32px] h-[32px]",
    strokeWidth: 5.5,
    gapClass: "gap-3",
    primaryClass: "text-[18px] leading-[22px]",
    secondaryClass: "text-[14px] leading-[18px]",
    lineGapClass: "gap-[3px]",
    borderRadius: "8px",
  },
};

/**
 * Reusable Playground for Laravel logo component.
 *
 * Implements:
 * - Square #0052FF container with 8px border radius
 * - Pure white Runway / Slide (#01) symbol (optically centered)
 * - Two-line wordmark:
 *   "Playground" (weight 600, 18px on large, -0.02em letter spacing, black)
 *   "for Laravel" (weight 500, 14px on large, #52525B)
 * - 3px vertical gap between text lines
 * - 12px gap between icon container and wordmark
 * - Responsive variants: Small (28px), Default (36px), Large (44px)
 * - Icon-only mode for compact navigation and favicon-related use.
 */
export function Logo({
  size,
  variant,
  iconOnly = false,
  className = "",
  boxClassName = "",
  logoClassName = "",
}: LogoProps) {
  let resolvedSize: LogoVariant = "large";
  let isIconOnly = iconOnly;

  if (variant === "icon") {
    isIconOnly = true;
    resolvedSize = size || "default";
  } else if (variant === "compact") {
    resolvedSize = size || "default";
  } else if (variant === "full") {
    resolvedSize = size || "large";
  } else if (variant === "small" || variant === "default" || variant === "large") {
    resolvedSize = size || variant;
  } else if (size) {
    resolvedSize = size;
  }

  const config = VARIANT_CONFIGS[resolvedSize] || VARIANT_CONFIGS.large;

  const iconBox = (
    <div
      className={`flex items-center justify-center shrink-0 bg-[#0052FF] text-white shadow-none border-0 ${config.boxClass} ${boxClassName}`}
      style={{ borderRadius: config.borderRadius }}
      aria-hidden={!isIconOnly}
    >
      <PlaygroundLogo
        className={`${config.iconClass} text-white shrink-0 ${logoClassName}`}
        strokeWidth={config.strokeWidth}
      />
    </div>
  );

  if (isIconOnly) {
    return (
      <div className={`inline-flex shrink-0 ${className}`}>
        {iconBox}
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center w-fit select-none ${config.gapClass} ${className}`}>
      {iconBox}
      <div className={`flex flex-col text-left justify-center ${config.lineGapClass}`}>
        <span
          className={`${config.primaryClass} font-semibold text-black dark:text-black tracking-[-0.02em] whitespace-nowrap`}
        >
          Playground
        </span>
        <span
          className={`${config.secondaryClass} font-medium text-[#52525B] dark:text-[#A1A1AA] tracking-normal whitespace-nowrap`}
        >
          for Laravel
        </span>
      </div>
    </div>
  );
}

/**
 * Standardized "Playground for Laravel" branding component alias.
 */
export const PlaygroundBrand = Logo;
export type PlaygroundBrandProps = LogoProps;
