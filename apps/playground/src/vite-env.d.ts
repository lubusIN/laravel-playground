/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PLAYGROUND_MODE?: string;
  readonly VITE_PLAYGROUND_REPOSITORY?: string;
  readonly VITE_PLAYGROUND_REF?: string;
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
