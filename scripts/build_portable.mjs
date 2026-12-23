import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const platform = process.platform;
const npmCommand = platform === "win32" ? "npm.cmd" : "npm";
const isDryRun = process.argv.includes("--dry-run");

const targets = {
  darwin: ["run", "package:macos"],
  win32: ["run", "desktop:package:portable"],
  linux: ["run", "desktop:package:portable"],
};

const args = targets[platform];
if (!args) {
  console.error(`[build-portable] Platform tidak didukung: ${platform}`);
  process.exit(1);
}

const platformName =
  platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux";

console.log(`[build-portable] Membangun artefak portable ${platformName}: ${npmCommand} ${args.join(" ")}`);
if (isDryRun) process.exit(0);

const result = spawnSync(npmCommand, args, {
  cwd: projectRoot,
  stdio: "inherit",
  shell: platform === "win32",
});

if (result.error) {
  console.error(`[build-portable] Gagal menjalankan builder: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`[build-portable] Build gagal dengan exit code ${result.status ?? "unknown"}.`);
  process.exit(result.status ?? 1);
}
