import os from "node:os";
import type { NextConfig } from "next";

const lanIPv4Hosts = Object.values(os.networkInterfaces()).flatMap((interfaces) =>
  (interfaces ?? [])
    .filter(
      (address) =>
        address.family === "IPv4" &&
        !address.internal &&
        !address.address.startsWith("169.254."),
    )
    .map((address) => address.address),
);

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "*.local",
    ...lanIPv4Hosts,
  ],
  // Enable standalone output for packaging and container builds.
  ...(process.env.DOCKER_STANDALONE ? { output: "standalone" as const } : {}),
  // Prevent Next.js NFT tracing from copying large local runtimes/bundles into .next/standalone
  outputFileTracingExcludes: {
    "*": [
      "./tts_engine/**",
      "./EduVis Chrome On-Device AI Studio.app/**",
      "./EduVis On-Device.app/**",
      "./dist/**",
      "./.data/**",
      "./macos/**",
      "./scripts/**",
      "./tests/**",
      "./backups/**",
    ],
  },
  ...(process.env.DOCKER_STANDALONE
    ? {
        outputFileTracingIncludes: {
          "/*": [
            "./node_modules/next/dist/server/**/*.js",
            "./node_modules/next/dist/lib/**/*.js",
            "./node_modules/next/dist/build/**/*.js",
            "./node_modules/next/dist/shared/**/*.js",
            "./node_modules/next/dist/telemetry/**/*.js",
            "./node_modules/next/dist/trace/**/*.js",
            "./node_modules/next/dist/client/**/*.js",
            "./node_modules/next/dist/cli/**/*.js",
          ],
        },
      }
    : {}),
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    turbopackMinify: false,
  },
};

export default nextConfig;
