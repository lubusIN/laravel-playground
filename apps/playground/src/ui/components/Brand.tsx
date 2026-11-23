import React, { type SVGProps } from "react";

export interface PlaygroundLogoProps extends SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number;
}

/**
 * Pure Prompt (`>_`) terminal prompt glyph in clean Heroicons outline style.
 * Uses currentColor for stroke styling so colors can be controlled by parent containers.
 * Optically and geometrically centered at (12, 12) in a 24x24 viewBox.
 */
export function PlaygroundLogo({
  className = "h-6 w-6 text-current shrink-0",
  strokeWidth = 2.5,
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

export type LogoVariant = "small" | "default" | "large";

export interface LogoProps {
  /**
   * Sizing variant for box, icon, and wordmark typography:
   * - 'small': 28px box, 17px icon, 14px primary text
   * - 'default': 36px box, 22px icon, 16px primary text
   * - 'large': 44px box, 26px icon, 18px primary text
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
}

const VARIANT_CONFIGS: Record<LogoVariant, VariantConfig> = {
  small: {
    boxClass: "w-[28px] h-[28px]",
    iconClass: "w-[17px] h-[17px]",
    strokeWidth: 2.5,
    gapClass: "gap-2",
    primaryClass: "text-[14px] leading-[17px]",
    secondaryClass: "text-[11px] leading-[13px]",
    lineGapClass: "gap-[1px]",
  },
  default: {
    boxClass: "w-[36px] h-[36px]",
    iconClass: "w-[22px] h-[22px]",
    strokeWidth: 2.5,
    gapClass: "gap-2.5",
    primaryClass: "text-[16px] leading-[19px]",
    secondaryClass: "text-[12px] leading-[15px]",
    lineGapClass: "gap-[2px]",
  },
  large: {
    boxClass: "w-[44px] h-[44px]",
    iconClass: "w-[26px] h-[26px]",
    strokeWidth: 2.5,
    gapClass: "gap-3",
    primaryClass: "text-[18px] leading-[22px]",
    secondaryClass: "text-[13px] leading-[17px]",
    lineGapClass: "gap-[3px]",
  },
};

/**
 * Reusable Playground for Laravel logo component.
 *
 * Implements:
 * - Square #0052FF container with 8px border radius
 * - Pure white outline terminal prompt `>_` (optically centered)
 * - Two-line wordmark:
 *   "Playground" (weight 600, primary text, -0.02em letter spacing)
 *   "for Laravel" (weight 400, secondary text)
 * - Three variants: Small (28px), Default (36px), Large (44px)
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
      className={`flex items-center justify-center shrink-0 bg-[#0052FF] text-white rounded-[8px] shadow-none border-0 ${config.boxClass} ${boxClassName}`}
      style={{ borderRadius: "8px" }}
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
          className={`${config.primaryClass} font-semibold text-black dark:text-[#FAFAFA] tracking-[-0.02em] whitespace-nowrap`}
        >
          Playground
        </span>
        <span
          className={`${config.secondaryClass} font-normal text-[#52525B] dark:text-[#A1A1AA] tracking-normal whitespace-nowrap`}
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
