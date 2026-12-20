import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  getMissingTtsAssets,
  venvExecutablePath,
  venvPythonPath,
} from "../desktop/bootstrap.mjs";

test("desktop bootstrap checks the complete local TTS asset set", async () => {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), "eduvis-tts-assets-"));
  try {
    const missing = getMissingTtsAssets(dataDirectory);
    assert.ok(missing.includes("TTS-Indonesia-Gratis/config.json"));
    assert.ok(missing.includes("models/piper/id_ID-news_tts-medium-q8.onnx"));

    for (const relativePath of missing) {
      const filePath = path.join(dataDirectory, relativePath);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, "test asset");
    }

    assert.deepEqual(getMissingTtsAssets(dataDirectory), []);
  } finally {
    await rm(dataDirectory, { recursive: true, force: true });
  }
});

test("desktop bootstrap resolves Windows and Unix virtualenv executables", () => {
  assert.equal(venvPythonPath("app-data/venv", "win32"), path.join("app-data/venv", "Scripts", "python.exe"));
  assert.equal(venvExecutablePath("app-data/venv", "litert-lm", "win32"), path.join("app-data/venv", "Scripts", "litert-lm.exe"));
  assert.equal(venvPythonPath("app-data/venv", "linux"), path.join("app-data/venv", "bin", "python"));
  assert.equal(venvExecutablePath("app-data/venv", "litert-lm", "linux"), path.join("app-data/venv", "bin", "litert-lm"));
});
