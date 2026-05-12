import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#0a0a0b",
          900: "#101013",
          850: "#15151a",
          800: "#1a1a20",
          700: "#22232a",
          600: "#2c2d36",
          500: "#3a3b46",
          400: "#5a5b66",
          300: "#8a8b96",
          200: "#bdbec8",
          100: "#e7e8ee",
        },
        accent: {
          DEFAULT: "#7c9cff",
          muted: "#4f6abf",
        },
        ok: "#5ad07f",
        err: "#ff6b6b",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
        mono: ["JetBrains Mono", "Menlo", "Monaco", "Consolas", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
