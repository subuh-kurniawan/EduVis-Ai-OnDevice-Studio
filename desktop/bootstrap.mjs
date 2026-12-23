import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const TTS_REQUIRED_ASSETS = [
  "models/piper/id_ID-news_tts-medium-q8.onnx",
  "models/piper/id_ID-news_tts-medium-q8.onnx.json",
  "models/mengetik_voice_id_onnx/bundle.json",
  "models/tts_indonesia/checkpoint_1260000-inference.pth",
  "TTS-Indonesia-Gratis/config.json",
  "TTS-Indonesia-Gratis/g2p_id/data/speakers.pth",
  "TTS-Indonesia-Gratis/g2p_id/model/bert_pron.onnx",
];

function pythonCandidates(platform) {
  if (platform === "win32") {
    return [
      ...[14, 13, 12, 11, 10].map((minor) => ({
        command: "py",
        args: [`-3.${minor}`],
      })),
      { command: "python", args: [] },
      { command: "python3", args: [] },
    ];
  }

  return [
    ...[14, 13, 12, 11, 10].map((minor) => ({
      command: `python3.${minor}`,
      args: [],
    })),
    { command: "python3", args: [] },
    { command: "python", args: [] },
  ];
}

export function findPython({
  minimumMinor = 10,
  exactMinor,
  platform = process.platform,
} = {}) {
  for (const candidate of pythonCandidates(platform)) {
    const result = spawnSync(candidate.command, [...candidate.args, "--version"], {
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
    });
    if (result.error || result.status !== 0) continue;

    const output = `${result.stdout ?? ""} ${result.stderr ?? ""}`;
    const match = output.match(/Python\s+(\d+)\.(\d+)(?:\.(\d+))?/i);
    if (!match) continue;

    const major = Number(match[1]);
    const minor = Number(match[2]);
    if (major !== 3 || (exactMinor !== undefined ? minor !== exactMinor : minor < minimumMinor)) {
      continue;
    }

    return {
      ...candidate,
      version: `${major}.${minor}${match[3] ? `.${match[3]}` : ""}`,
    };
  }

  return null;
}

export function venvPythonPath(venvDirectory, platform = process.platform) {
  return platform === "win32"
    ? path.join(venvDirectory, "Scripts", "python.exe")
    : path.join(venvDirectory, "bin", "python");
}

export function venvExecutablePath(venvDirectory, name, platform = process.platform) {
  return platform === "win32"
    ? path.join(venvDirectory, "Scripts", `${name}.exe`)
    : path.join(venvDirectory, "bin", name);
}

export function getMissingTtsAssets(dataDirectory) {
  return TTS_REQUIRED_ASSETS.filter((relativePath) => {
    const candidate = path.join(dataDirectory, relativePath);
    try {
      return !fs.statSync(candidate).isFile();
    } catch {
      return true;
    }
  });
}

export function runProcess(command, args, { cwd, env, onOutput } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    child.stdout.on("data", (chunk) => onOutput?.(chunk.toString(), "stdout"));
    child.stderr.on("data", (chunk) => onOutput?.(chunk.toString(), "stderr"));
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `${path.basename(command)} exited with ${signal ? `signal ${signal}` : `code ${code ?? "unknown"}`}.`,
        ),
      );
    });
  });
}

export async function setupTtsRuntime({
  dataDirectory,
  scriptPath,
  requirementsPath,
  python,
  onOutput,
}) {
  await runProcess(
    python.command,
    [...python.args, scriptPath],
    {
      cwd: dataDirectory,
      env: {
        ...process.env,
        EDUVIS_TTS_DATA_DIR: dataDirectory,
        EDUVIS_TTS_REQUIREMENTS_FILE: requirementsPath,
      },
      onOutput,
    },
  );
}

export { TTS_REQUIRED_ASSETS };
