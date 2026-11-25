import type { Config } from "tailwindcss";
import defaultTheme from "tailwindcss/defaultTheme";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#f6f7f9",
        panel: "#ffffff",
        border: "rgba(17, 24, 39, 0.12)",
        muted: "#6b7280",
        brand: "var(--brand-primary, #ff2d20)"
      },
      fontFamily: {
        sans: ["var(--font-ui)", ...defaultTheme.fontFamily.sans],
        mono: ["var(--font-code)", ...defaultTheme.fontFamily.mono]
      },
      borderRadius: {
        button: "var(--button-radius, 8px)",
        lg: "var(--button-radius, 8px)"
      }
    }
  },
  plugins: []
} satisfies Config;
