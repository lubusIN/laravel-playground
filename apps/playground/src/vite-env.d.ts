/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PLAYGROUND_MODE?: string;
  readonly VITE_PLAYGROUND_REPOSITORY?: string;
  readonly VITE_PLAYGROUND_REF?: string;
  readonly VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW?: string;
  readonly VITE_PLAYGROUND_PREBUILT_EXPERIMENT?: string;
  readonly VITE_PLAYGROUND_PREBUILT_ACTIVATION?: string;
  readonly VITE_PLAYGROUND_RELEASE_TRACKING?: string;
  readonly VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN?: string;
  readonly VITE_COMPOSER_PROXY_URL?: string;
  readonly VITE_ICU_DATA_URL?: string;
  readonly VITE_BROWSER_RUNTIME_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "virtual:tailwind-intellisense" {
  export const tailwindClasses: string[];
  export const tailwindVariants: string[];
  export const tailwindIntellisenseError: string | undefined;
}

declare module "virtual:php-wasm-icu-bytes" {
  export function loadIcuData(): Promise<ArrayBuffer>;
}

declare module "@php-wasm/web-8-3" {
  export function getIntlExtensionPath(): Promise<string>;
}

declare module "@php-wasm/web-8-4" {
  export function getIntlExtensionPath(): Promise<string>;
}
