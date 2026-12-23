import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const isLinux = process.platform === "linux";

if (!isWindows && !isLinux) {
  throw new Error(
    "Build Windows installers on Windows and Linux packages on Linux. Use the desktop-build GitHub Actions workflow from other operating systems.",
  );
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: "inherit",
    shell: isWindows,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} failed with exit code ${result.status ?? "unknown"}.`);
  }
}

const npm = isWindows ? "npm.cmd" : "npm";
run(npm, ["run", "build:desktop"]);
run(npm, [
  "exec",
  "--",
  "electron-builder",
  isWindows ? "--win" : "--linux",
  "--publish",
  "never",
]);
