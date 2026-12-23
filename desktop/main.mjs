import { app, BrowserWindow, dialog, Menu, shell, utilityProcess } from "electron";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findPython,
  getMissingTtsAssets,
  setupTtsRuntime,
} from "./bootstrap.mjs";

const isSmokeTest = process.argv.includes("--smoke-test");
const isProductionSmokeTest = process.argv.includes("--production-smoke-test");
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isPackaged = app.isPackaged;
const useProductionServer = isPackaged || isProductionSmokeTest;
const startupTimeoutMs = 60_000;

let mainWindow;
let nextServer;
let serverPort;
let serverExitCode;
let isQuitting = false;
let serverStarted = false;

if (process.platform === "win32") {
  app.setAppUserModelId("com.eduvis.studio.desktop");
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(startApplication).catch((error) => {
    showStartupError(error);
  });
}

async function startApplication() {
  try {
    serverPort = await findAvailablePort();
    startNextServer(serverPort);
    await waitForNextServer(serverPort);
    serverStarted = true;

    if (isSmokeTest) {
      console.log(`[desktop] Next.js server ready at ${serverUrl(serverPort)}`);
      app.quit();
      return;
    }

    createMainWindow(serverPort);
    createRuntimeMenu();
    try {
      await offerFirstRunSetup();
    } catch (error) {
      showRuntimeError("Setup runtime awal gagal", error);
    }
  } catch (error) {
    showStartupError(error);
  }
}

function startNextServer(port) {
  const dataDirectory = app.getPath("userData");
  fs.mkdirSync(dataDirectory, { recursive: true });

  const serverDirectory = isPackaged
    ? path.join(process.resourcesPath, "next")
    : isProductionSmokeTest
      ? path.join(projectRoot, "dist", "desktop", "next")
      : projectRoot;
  const entryPoint = useProductionServer
    ? path.join(serverDirectory, "server.js")
    : path.join(projectRoot, "node_modules", "next", "dist", "bin", "next");
  const argumentsList = useProductionServer
    ? []
    : ["dev", "--hostname", "127.0.0.1", "--port", String(port)];

  if (!fs.existsSync(entryPoint)) {
    throw new Error(`Next.js entry point not found: ${entryPoint}`);
  }

  const environment = {
    ...process.env,
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    NEXT_TELEMETRY_DISABLED: "1",
    NODE_ENV: useProductionServer ? "production" : "development",
    EDUVIS_DATA_DIR: dataDirectory,
    EDUVIS_DB_PATH: path.join(dataDirectory, "eduvis.db"),
    EDUVIS_TTS_DATA_DIR: path.join(dataDirectory, "tts_engine"),
  };

  nextServer = utilityProcess.fork(entryPoint, argumentsList, {
    cwd: serverDirectory,
    env: environment,
    serviceName: "EduVis Chrome On-Device AI Studio Next.js server",
    stdio: "pipe",
  });

  nextServer.stdout?.on("data", (chunk) => {
    process.stdout.write(`[next] ${chunk}`);
  });
  nextServer.stderr?.on("data", (chunk) => {
    process.stderr.write(`[next] ${chunk}`);
  });
  nextServer.on("exit", (code) => {
    serverExitCode = code;
    if (serverStarted && !isQuitting) {
      const message = `The local Next.js server stopped unexpectedly (exit code ${code ?? "unknown"}).`;
      console.error(`[desktop] ${message}`);
      if (mainWindow && !mainWindow.isDestroyed()) {
        dialog.showErrorBox("EduVis Chrome On-Device AI Studio", message);
      }
      app.quit();
    }
  });
}

async function waitForNextServer(port) {
  const url = serverUrl(port);
  const deadline = Date.now() + startupTimeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    if (serverExitCode !== undefined) {
      throw new Error(
        `The local Next.js server exited during startup (exit code ${serverExitCode ?? "unknown"}).`,
      );
    }

    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_500) });
      if (response.ok) return;
      lastError = new Error(`The local server returned HTTP ${response.status}.`);
    } catch (error) {
      lastError = error;
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const detail = lastError instanceof Error ? ` ${lastError.message}` : "";
  throw new Error(`Next.js did not become ready within ${startupTimeoutMs / 1_000} seconds.${detail}`);
}

function createMainWindow(port) {
  const iconPath = isPackaged
    ? path.join(process.resourcesPath, "eduvis-icon.png")
    : path.join(projectRoot, "public", "eduvis-icon.png");
  const origin = serverUrl(port);

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 680,
    show: false,
    backgroundColor: "#111827",
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) {
      event.preventDefault();
      openExternalUrl(url);
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });

  mainWindow.loadURL(origin).catch((error) => {
    console.error("[desktop] Failed to load the local app.", error);
    if (mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox("EduVis Chrome On-Device AI Studio", "The local app page could not be loaded.");
    }
  });
}

function createRuntimeMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: "Audio Lokal",
      submenu: [
        {
          label: "Siapkan TTS/ASR lokal...",
          click: () => void setupTtsWithPrompt(),
        },
        {
          label: "Buka folder data TTS/ASR",
          click: () => void openTtsDataDirectory(),
        },
      ],
    },
    {
      label: "Bantuan",
      submenu: [
        {
          label: "Source TTS-Indonesia-Gratis",
          click: () => openExternalUrl("https://github.com/drat/TTS-Indonesia-Gratis"),
        },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

async function offerFirstRunSetup() {
  const dataDirectory = app.getPath("userData");
  fs.mkdirSync(dataDirectory, { recursive: true });
  const markerPath = path.join(dataDirectory, "runtime-setup-offered-v1");
  if (fs.existsSync(markerPath)) return;
  fs.writeFileSync(markerPath, new Date().toISOString());

  await setupTtsWithPrompt({ firstRun: true });
}

async function setupTtsWithPrompt({ firstRun = false } = {}) {
  const ttsDataDirectory = getTtsDataDirectory();
  fs.mkdirSync(ttsDataDirectory, { recursive: true });
  const missingAssets = getMissingTtsAssets(ttsDataDirectory);
  if (missingAssets.length > 0) {
    const result = await showMessageBox({
      type: "info",
      title: "Aset TTS/ASR diperlukan",
      message: firstRun
        ? "TTS/ASR lokal tersedia sebagai opsi, tetapi asetnya tidak disertakan."
        : "Aset TTS lokal belum lengkap.",
      detail:
        `Salin source dan model pihak ketiga ke folder berikut sebelum memasang dependensi:\n${ttsDataDirectory}\n\n` +
        `File yang belum ditemukan:\n${missingAssets.map((file) => `• ${file}`).join("\n")}\n\n` +
        "Tinjau lisensi upstream terlebih dahulu. Aplikasi tidak mengunduh aset model.",
      buttons: ["Buka folder", "Nanti"],
      defaultId: 0,
      cancelId: 1,
    });
    if (result.response === 0) await openTtsDataDirectory();
    return;
  }

  const python = findPython({ exactMinor: 11 });
  if (!python) {
    const result = await showMessageBox({
      type: "warning",
      title: "Python 3.11 diperlukan",
      message: "Tidak ditemukan Python 3.11.",
      detail: "TTS lokal memerlukan Python 3.11. Pasang Python 3.11, lalu ulangi setup ini.",
      buttons: ["Buka python.org", "Tutup"],
      defaultId: 0,
      cancelId: 1,
    });
    if (result.response === 0) openExternalUrl("https://www.python.org/downloads/");
    return;
  }

  const confirmation = await showMessageBox({
    type: "warning",
    title: "Konfirmasi setup TTS/ASR",
    message: "Pasang dependensi Python untuk TTS/ASR lokal?",
    detail:
      `Setup memakai Python ${python.version}, membuat virtual environment di:\n${path.join(ttsDataDirectory, ".venv_tts")}\n\n` +
      "Paket akan diunduh dari indeks yang ditentukan requirements. Model dan source tidak diunduh. Pastikan Anda telah meninjau lisensi aset.",
    buttons: ["Pasang dependensi", "Batal"],
    defaultId: 1,
    cancelId: 1,
  });
  if (confirmation.response !== 0) return;

  try {
    const runtimeDirectory = getRuntimeDirectory();
    await setupTtsRuntime({
      dataDirectory: ttsDataDirectory,
      scriptPath: path.join(runtimeDirectory, "scripts", "setup_local_tts.py"),
      requirementsPath: path.join(runtimeDirectory, "tts_engine", "requirements-live.txt"),
      python,
      onOutput: logSetupOutput,
    });
    await showMessageBox({
      type: "info",
      title: "TTS/ASR siap",
      message: "Dependensi TTS/ASR berhasil disiapkan.",
      buttons: ["Mengerti"],
    });
  } catch (error) {
    showRuntimeError("Setup TTS/ASR gagal", error);
  }
}

function getRuntimeDirectory() {
  return isPackaged || isProductionSmokeTest
    ? path.join(process.resourcesPath, "next")
    : projectRoot;
}

function getTtsDataDirectory() {
  return path.join(app.getPath("userData"), "tts_engine");
}

async function openTtsDataDirectory() {
  const directory = getTtsDataDirectory();
  fs.mkdirSync(directory, { recursive: true });
  const error = await shell.openPath(directory);
  if (error) showRuntimeError("Folder data TTS/ASR tidak dapat dibuka", error);
}

function logSetupOutput(output, stream) {
  const target = stream === "stderr" ? process.stderr : process.stdout;
  target.write(`[audio-setup] ${output}`);
}

async function showMessageBox(options) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return dialog.showMessageBox(mainWindow, options);
  }
  return dialog.showMessageBox(options);
}

function showRuntimeError(title, error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[desktop] ${title}.`, error);
  void showMessageBox({
    type: "error",
    title,
    message,
    buttons: ["Tutup"],
  });
}

function openExternalUrl(url) {
  let target;
  try {
    target = new URL(url);
  } catch (error) {
    console.error("[desktop] Refusing to open an invalid external URL.", error);
    return;
  }

  if (target.protocol !== "https:" && target.protocol !== "http:") return;
  shell.openExternal(target.toString()).catch((error) => {
    console.error("[desktop] Failed to open the external link.", error);
  });
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("Could not allocate a local port for the app server."));
        return;
      }

      probe.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(address.port);
      });
    });
  });
}

function serverUrl(port) {
  return `http://127.0.0.1:${port}`;
}

function showStartupError(error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[desktop] Failed to start the local app server.", error);
  if (process.argv.includes("--smoke-test")) {
    process.exitCode = 1;
    app.exit(1);
  } else {
    dialog.showErrorBox(
      "EduVis Chrome On-Device AI Studio could not start",
      `${message}\n\nCheck that the application files are installed correctly.`,
    );
    app.quit();
  }
}

app.on("before-quit", () => {
  isQuitting = true;
  if (nextServer && !nextServer.killed) {
    try {
      nextServer.kill();
    } catch {
      // ignore kill errors during shutdown
    }
  }
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("activate", () => {
  if (mainWindow === undefined && serverPort !== undefined) {
    createMainWindow(serverPort);
  }
});
