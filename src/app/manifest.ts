import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "EduVis Chrome On-Device AI Studio",
    short_name: "EduVis Chrome AI",
    description:
      "Workspace AI 100% lokal berbasis LiteRT-LM dengan Generative UI, Agent Tools, RAG Dokumen, Podcast 2-Host, dan Mode Live.",
    start_url: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0b0c10",
    theme_color: "#007aff",
    icons: [
      {
        src: "/eduvis-icon.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/eduvis-icon.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
