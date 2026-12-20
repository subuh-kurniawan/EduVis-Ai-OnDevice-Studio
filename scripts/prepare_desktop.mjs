import { cp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standaloneDirectory = path.join(projectRoot, ".next", "standalone");
const outputDirectory = path.join(projectRoot, "dist", "desktop");
const runtimeDirectory = path.join(outputDirectory, "next");

if (!(await stat(path.join(standaloneDirectory, "server.js")).catch(() => null))) {
  throw new Error("Next.js standalone output is missing. Run `npm run build:desktop` first.");
}

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });
await cp(standaloneDirectory, runtimeDirectory, {
  recursive: true,
  filter: (source) => !path.basename(source).startsWith(".env"),
});

const staticDirectory = path.join(projectRoot, ".next", "static");
if (await stat(staticDirectory).catch(() => null)) {
  await cp(staticDirectory, path.join(runtimeDirectory, ".next", "static"), {
    recursive: true,
  });
}

const publicDirectory = path.join(projectRoot, "public");
if (await stat(publicDirectory).catch(() => null)) {
  await cp(publicDirectory, path.join(runtimeDirectory, "public"), {
    recursive: true,
  });
}

const runtimeScriptsDirectory = path.join(runtimeDirectory, "scripts");
const runtimeTtsDirectory = path.join(runtimeDirectory, "tts_engine");
await mkdir(runtimeScriptsDirectory, { recursive: true });
await mkdir(runtimeTtsDirectory, { recursive: true });
await Promise.all([
  cp(
    path.join(projectRoot, "scripts", "start_local.py"),
    path.join(runtimeScriptsDirectory, "start_local.py"),
  ),
  cp(
    path.join(projectRoot, "scripts", "setup_local_tts.py"),
    path.join(runtimeScriptsDirectory, "setup_local_tts.py"),
  ),
  cp(
    path.join(projectRoot, "tts_engine", "tts_server.py"),
    path.join(runtimeTtsDirectory, "tts_server.py"),
  ),
  cp(
    path.join(projectRoot, "tts_engine", "requirements-live.txt"),
    path.join(runtimeTtsDirectory, "requirements-live.txt"),
  ),
]);

for (const name of await readdir(runtimeDirectory)) {
  if (name.startsWith(".env")) {
    await rm(path.join(runtimeDirectory, name), { recursive: true, force: true });
  }
}

const sourceIcon = path.join(publicDirectory, "eduvis-icon.png");
const iconPng = await sharp(sourceIcon).resize(512, 512).png().toBuffer();
const iconPng256 = await sharp(sourceIcon).resize(256, 256).png().toBuffer();
await writeFile(path.join(outputDirectory, "eduvis-icon.png"), iconPng);

const iconHeader = Buffer.alloc(22);
iconHeader.writeUInt16LE(0, 0);
iconHeader.writeUInt16LE(1, 2);
iconHeader.writeUInt16LE(1, 4);
iconHeader.writeUInt8(0, 6);
iconHeader.writeUInt8(0, 7);
iconHeader.writeUInt8(0, 8);
iconHeader.writeUInt8(0, 9);
iconHeader.writeUInt16LE(1, 10);
iconHeader.writeUInt16LE(32, 12);
iconHeader.writeUInt32LE(iconPng256.length, 14);
iconHeader.writeUInt32LE(iconHeader.length, 18);
await writeFile(
  path.join(outputDirectory, "eduvis-icon.ico"),
  Buffer.concat([iconHeader, iconPng256]),
);

console.log(`[desktop] Prepared standalone Next.js app at ${runtimeDirectory}`);
