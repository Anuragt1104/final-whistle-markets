import type { Config } from "tailwindcss";

// Design language: "the broadcast, not the terminal".
// Floodlit-night navy base, LED-board amber as the signature accent (the 4th
// official's stoppage-time board), green/red reserved for strictly semantic
// yes/win vs no/loss. Display type is condensed broadcast-poster style.
const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Floodlit stadium night
        night: {
          950: "#06080F",
          900: "#0A0D16",
          800: "#0F131F",
          700: "#161B2A",
          600: "#1F2536",
        },
        chalk: "#F4F1E8",
        muted: "#8B938D",
        // Signature: stoppage-time LED board amber
        board: {
          400: "#C7FF00",
          500: "#AEE600",
          600: "#8FBD00",
        },
        // Strictly semantic
        grass: {
          300: "#D9FF66",
          400: "#C7FF00",
          500: "#AEE600",
          600: "#8FBD00",
        },
        hot: {
          300: "#FF9B52",
          400: "#FF6B00",
          500: "#D95900",
        },
        // Back-compat aliases used by older utility classes
        pitch: {
          900: "#050706",
          800: "#0A0D0B",
          700: "#111612",
          600: "#1A211C",
          500: "#283029",
        },
        whistle: "#C7FF00",
      },
      fontFamily: {
        display: ["Barlow Condensed", "Impact", "sans-serif"],
        sans: ["Inter Tight", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        card: "0 1px 0 rgba(255,255,255,0.04) inset, 0 16px 40px -16px rgba(0,0,0,0.7)",
        moment: "0 0 0 1px rgba(255,184,0,0.25), 0 12px 48px -12px rgba(255,184,0,0.25)",
      },
      keyframes: {
        "price-up": {
          "0%": { backgroundColor: "rgba(34,197,94,0.35)" },
          "100%": { backgroundColor: "transparent" },
        },
        "price-down": {
          "0%": { backgroundColor: "rgba(255,75,68,0.35)" },
          "100%": { backgroundColor: "transparent" },
        },
        "board-flash": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.55" },
        },
        drain: {
          from: { width: "100%" },
          to: { width: "0%" },
        },
        "slam-in": {
          "0%": { transform: "translateX(-32px) skewX(-6deg)", opacity: "0" },
          "60%": { transform: "translateX(4px) skewX(0deg)", opacity: "1" },
          "100%": { transform: "translateX(0)", opacity: "1" },
        },
        "goal-pop": {
          "0%": { transform: "scale(1)" },
          "35%": { transform: "scale(1.35)" },
          "100%": { transform: "scale(1)" },
        },
      },
      animation: {
        "price-up": "price-up 0.9s ease-out",
        "price-down": "price-down 0.9s ease-out",
        "board-flash": "board-flash 1.1s ease-in-out infinite",
        "slam-in": "slam-in 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.2)",
        "goal-pop": "goal-pop 0.7s cubic-bezier(0.2, 0.9, 0.3, 1.4)",
      },
    },
  },
  plugins: [],
};

export default config;
