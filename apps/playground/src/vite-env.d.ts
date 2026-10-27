/// <reference types="vite/client" />

declare module "virtual:tailwind-intellisense" {
  export const tailwindClasses: string[];
  export const tailwindVariants: string[];
  export const tailwindIntellisenseError: string | undefined;
}
