import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Link preview images read chain data, the font and map shapes from disk.
  outputFileTracingIncludes: {
    "/**/opengraph-image*": ["./public/data/**/*", "./node_modules/@fontsource/overpass/files/overpass-latin-*-normal.woff"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
