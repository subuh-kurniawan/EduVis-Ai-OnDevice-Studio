import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const platform = process.platform;
const npmCommand = platform === "win32" ? "npm.cmd" : "npm";
const isDryRun = process.argv.includes("--dry-run");

const buildCommands = {
  darwin: ["run", "package:macos"],
  win32: ["run", "desktop:package"],
  linux: ["run", "desktop:package"],
};

const args = buildCommands[platform];
if (!args) {
  console.error(`[build-platform] Platform tidak didukung: ${platform}`);
  process.exit(1);
}

const platformName =
  platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux";

console.log(`[build-platform] Membangun paket ${platformName} dengan perintah: ${npmCommand} ${args.join(" ")}`);
if (isDryRun) process.exit(0);

const result = spawnSync(npmCommand, args, {
  cwd: projectRoot,
  stdio: "inherit",
  shell: platform === "win32",
});

if (result.error) {
  console.error(`[build-platform] Gagal menjalankan builder: ${result.error.message}`);
  process.exit(1);
}

if (result.status !== 0) {
  console.error(`[build-platform] Build gagal dengan exit code ${result.status ?? "unknown"}.`);
  process.exit(result.status ?? 1);
}

console.log(`[build-platform] Paket ${platformName} selesai.`);
