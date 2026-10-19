import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  css: {
    // This app is deliberately independent of the Tailwind/PostCSS setup in
    // the parent Git City clone. Keep its static Vercel build self-contained.
    postcss: { plugins: [] },
  },
});
