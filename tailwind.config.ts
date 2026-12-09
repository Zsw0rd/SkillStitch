import type { Config } from "tailwindcss";
// Tokens documented in docs/DESIGN_SYSTEM.md. Keep names stable: pages rely on them.
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#f7f4ef",
        "paper-soft": "#efeae3",
        surface: "#fdfbf8",
        ink: "#202723",
        muted: "#5f6863",
        line: "#e3ded6",
        "line-strong": "#d3ccc1",
        forest: "#234d43",
        moss: "#397065",
        sage: "#a8c0b5",
        "sage-soft": "#e3ece7",
        sand: "#dccdbb",
        // Legacy alias: highlight background.
        lime: "#e3ece7",
        // Danger / error only.
        rust: "#a3402c",
        peach: "#f6e5de",
        sky: "#2f5a73",
      },
      fontFamily: {
        sans: ["Manrope", "Segoe UI", "Arial", "sans-serif"],
        display: ["Manrope", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      boxShadow: {
        soft: "0 1px 0 rgba(32,39,35,0.03), 0 6px 20px -8px rgba(32,39,35,0.08)",
        lift: "0 1px 0 rgba(32,39,35,0.04), 0 18px 44px -16px rgba(32,39,35,0.22)",
      },
      transitionTimingFunction: {
        calm: "cubic-bezier(.2,.7,.2,1)",
      },
    },
  },
  plugins: [],
} satisfies Config;
