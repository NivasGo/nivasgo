import { tokens } from "@nivasgo/ui-tokens";
import type { MetadataRoute } from "next";

// Web app manifest: name, theme and the brand icons (packages/ui-tokens/brand/build_brand.py).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "NivasGo",
    short_name: "NivasGo",
    description:
      "Verified places to live across Telangana and Andhra Pradesh, with real availability.",
    start_url: "/",
    display: "standalone",
    background_color: tokens.color.surface,
    theme_color: tokens.color.ink,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
