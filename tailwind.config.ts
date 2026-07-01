import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Pitch-inspired palette
        pitch: {
          900: "#0a0f0d",
          800: "#0f1714",
          700: "#16221d",
          600: "#1f312a",
          500: "#2a4339",
        },
        grass: {
          400: "#3ddc84",
          500: "#22c55e",
          600: "#16a34a",
        },
        chalk: "#e7f0ec",
        whistle: "#f5c84b",
      },
      fontFamily: {
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        card: "0 1px 0 rgba(255,255,255,0.04) inset, 0 12px 30px -12px rgba(0,0,0,0.6)",
      },
    },
  },
  plugins: [],
};

export default config;
