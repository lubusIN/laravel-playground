import React, { createContext, useContext, useEffect, useLayoutEffect } from "react";
import {
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_DOCUMENT_TITLE,
  DEFAULT_FAVICON_HREF,
  DEFAULT_PLAYGROUND_BRANDING,
  type ResolvedBranding,
} from "../../setup/brandingService";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface BrandingContextValue {
  branding: ResolvedBranding;
  resolving: boolean;
}

const BrandingContext = createContext<BrandingContextValue>({
  branding: DEFAULT_PLAYGROUND_BRANDING,
  resolving: false,
});

export function BrandingProvider({
  branding,
  resolving = false,
  children,
}: {
  branding: ResolvedBranding;
  resolving?: boolean;
  children: React.ReactNode;
}) {
  useIsomorphicLayoutEffect(() => {
    applyDocumentBranding(branding, resolving);
  }, [branding, resolving]);

  return (
    <BrandingContext.Provider value={{ branding, resolving }}>
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}

/**
 * Applies resolved branding CSS design tokens, browser tab title, theme-color meta,
 * and favicon strictly to the parent Playground document (never inside the Laravel preview iframe).
 */
export function applyDocumentBranding(branding: ResolvedBranding, resolving = false): void {
  if (typeof document === "undefined") return;

  const rootStyle = document.documentElement.style;
  if (branding.isCustomShellBranded) {
    rootStyle.setProperty("--brand-primary", branding.primaryColor);
    rootStyle.setProperty("--brand-primary-hover", branding.primaryHover);
    rootStyle.setProperty("--brand-primary-foreground", branding.primaryForeground);
    rootStyle.setProperty("--brand-primary-tint", branding.primaryTint);
    rootStyle.setProperty("--brand-primary-ring", branding.primaryRing);
  } else {
    rootStyle.setProperty("--brand-primary", DEFAULT_BRAND_PRIMARY);
    rootStyle.setProperty("--brand-primary-hover", DEFAULT_PLAYGROUND_BRANDING.primaryHover);
    rootStyle.setProperty("--brand-primary-foreground", DEFAULT_PLAYGROUND_BRANDING.primaryForeground);
    rootStyle.setProperty("--brand-primary-tint", DEFAULT_PLAYGROUND_BRANDING.primaryTint);
    rootStyle.setProperty("--brand-primary-ring", DEFAULT_PLAYGROUND_BRANDING.primaryRing);
  }

  // Document title
  if (branding.isCustomShellBranded) {
    document.title = branding.documentTitle || branding.appName;
  } else if (resolving) {
    document.title = branding.appName ? `Loading ${branding.appName}` : "Loading application";
  } else {
    document.title = DEFAULT_DOCUMENT_TITLE;
  }

  // Favicon: only override in dedicated custom-branded deployments
  const targetFavicon = branding.isCustomShellBranded
    ? branding.faviconHref || DEFAULT_FAVICON_HREF
    : DEFAULT_FAVICON_HREF;

  let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!iconLink) {
    iconLink = document.createElement("link");
    iconLink.rel = "icon";
    document.head.appendChild(iconLink);
  }
  if (iconLink.getAttribute("href") !== targetFavicon) {
    iconLink.setAttribute("href", targetFavicon);
    if (targetFavicon.startsWith("data:image/svg+xml")) {
      iconLink.type = "image/svg+xml";
    } else if (targetFavicon.startsWith("data:image/png")) {
      iconLink.type = "image/png";
    } else if (targetFavicon.startsWith("data:image/x-icon")) {
      iconLink.type = "image/x-icon";
    } else if (targetFavicon.endsWith(".svg")) {
      iconLink.type = "image/svg+xml";
    } else {
      iconLink.removeAttribute("type");
    }
  }

  // Theme color meta
  const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.content = branding.isCustomShellBranded ? branding.primaryColor : "#171717";
  }
}
