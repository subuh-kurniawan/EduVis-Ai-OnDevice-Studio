import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { NextRequest } from "next/server";
import { GEMINI_TTS_MAX_API_KEYS } from "@/lib/gemini-tts-config";
import { geminiTtsKeyRotator, GeminiTtsError } from "@/lib/gemini-tts";
import { mapStyleForEngine } from "@/lib/tts-preferences";

export const runtime = "nodejs";

const execFileAsync = promisify(execFile);

const LOCAL_TTS_CODE_DIR = path.join(process.cwd(), "tts_engine");
const LOCAL_TTS_DIR = process.env.EDUVIS_TTS_DATA_DIR?.trim()
  ? path.resolve(process.env.EDUVIS_TTS_DATA_DIR)
  : LOCAL_TTS_CODE_DIR;
const LOCAL_TTS_SCRIPT = path.join(LOCAL_TTS_CODE_DIR, "tts_server.py");
const LOCAL_TTS_SETUP_SCRIPT = path.join(process.cwd(), "scripts", "setup_local_tts.py");
const LOCAL_TTS_REQUIREMENTS = path.join(LOCAL_TTS_CODE_DIR, "requirements-live.txt");
const LOCAL_TTS_BOOTSTRAP_PYTHON =
  process.env.EDUVIS_TTS_BOOTSTRAP_PYTHON?.trim() || "python3.11";
const LOCAL_TTS_PORT = Number(process.env.EDUVIS_TTS_PORT || 18766);
const LOCAL_TTS_IDLE_TIMEOUT_MS = 120_000;
const TTS_SETUP_REQUIRED_FILES = [
  "models/piper/id_ID-news_tts-medium-q8.onnx",
  "models/piper/id_ID-news_tts-medium-q8.onnx.json",
  "models/tts_indonesia/checkpoint_1260000-inference.pth",
  "TTS-Indonesia-Gratis/LICENSE",
  "TTS-Indonesia-Gratis/g2p_id/data/config.json",
  "TTS-Indonesia-Gratis/g2p_id/data/speakers.pth",
  "TTS-Indonesia-Gratis/g2p_id/model/bert_pron.onnx",
];

type TtsSetupState = "idle" | "running" | "completed" | "failed";
interface TtsSetupStatus {
  state: TtsSetupState;
  message: string;
}

declare global {
  var __eduvisTtsSetupProc: ChildProcess | undefined;
  var __eduvisTtsSetupStatus: TtsSetupStatus | undefined;
}

function resolveTtsPythonExecutable(): string | null {
  const candidates = [
    process.env.EDUVIS_TTS_PYTHON,
    path.join(LOCAL_TTS_DIR, ".venv_tts", "Scripts", "python.exe"),
    path.join(LOCAL_TTS_DIR, ".venv_tts", "bin", "python3"),
    path.join(LOCAL_TTS_DIR, ".venv_tts", "bin", "python"),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function areTtsAssetsReady(): boolean {
  return TTS_SETUP_REQUIRED_FILES.every((file) => fs.existsSync(path.join(LOCAL_TTS_DIR, file)));
}

function isTtsRuntimeReady(): boolean {
  return (
    Boolean(resolveTtsPythonExecutable()) &&
    fs.existsSync(path.join(LOCAL_TTS_DIR, ".venv_tts", ".eduvis-tts-setup-complete")) &&
    areTtsAssetsReady()
  );
}

function getTtsSetupStatus(): TtsSetupStatus {
  if (isTtsRuntimeReady()) {
    return { state: "completed", message: "Neural TTS siap digunakan." };
  }
  return (
    globalThis.__eduvisTtsSetupStatus ?? {
      state: "idle",
      message: "Neural TTS belum dipasang.",
    }
  );
}

function startTtsSetup(): TtsSetupStatus {
  if (isTtsRuntimeReady()) {
    return { state: "completed", message: "Neural TTS siap digunakan." };
  }
  if (!fs.existsSync(LOCAL_TTS_SETUP_SCRIPT) || !fs.existsSync(LOCAL_TTS_REQUIREMENTS)) {
    throw new Error("Paket setup Neural TTS tidak lengkap.");
  }
  if (
    globalThis.__eduvisTtsSetupProc &&
    globalThis.__eduvisTtsSetupProc.exitCode === null
  ) {
    return getTtsSetupStatus();
  }

  globalThis.__eduvisTtsSetupStatus = {
    state: "running",
    message: "Memulai pemasangan Neural TTS...",
  };
  const setupEnv: NodeJS.ProcessEnv = {
    ...process.env,
    EDUVIS_TTS_DATA_DIR: LOCAL_TTS_DIR,
    EDUVIS_TTS_REQUIREMENTS_FILE: LOCAL_TTS_REQUIREMENTS,
  };
  delete setupEnv.PYTHONPATH;
  delete setupEnv.PYTHONHOME;
  if (process.env.EDUVIS_TTS_PYTHONHOME) {
    setupEnv.PYTHONHOME = process.env.EDUVIS_TTS_PYTHONHOME;
  }

  try {
    const child = spawn(
      /*turbopackIgnore: true*/ LOCAL_TTS_BOOTSTRAP_PYTHON,
      ["-u", LOCAL_TTS_SETUP_SCRIPT],
      {
        cwd: process.cwd(),
        env: setupEnv,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    globalThis.__eduvisTtsSetupProc = child;
    let outputTail = "";
    let settled = false;
    const finish = (state: TtsSetupState, message: string) => {
      if (settled) return;
      settled = true;
      globalThis.__eduvisTtsSetupStatus = { state, message };
      if (globalThis.__eduvisTtsSetupProc === child) {
        globalThis.__eduvisTtsSetupProc = undefined;
      }
    };
    const captureOutput = (chunk: Buffer | string, isError: boolean) => {
      const text = chunk.toString();
      outputTail = `${outputTail}${text}`.slice(-8_000);
      const latestLine = outputTail
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .at(-1);
      if (latestLine && !settled) {
        globalThis.__eduvisTtsSetupStatus = {
          state: "running",
          message: latestLine.slice(-400),
        };
      }
      if (isError) console.error("[voice-setup]", text.trimEnd());
    };
    child.stdout?.on("data", (chunk: Buffer | string) => captureOutput(chunk, false));
    child.stderr?.on("data", (chunk: Buffer | string) => captureOutput(chunk, true));
    child.once("error", (error) => {
      finish("failed", `Tidak dapat menjalankan Python untuk setup TTS: ${error.message}`);
    });
    child.once("close", (code) => {
      if (code === 0 && isTtsRuntimeReady()) {
        finish("completed", "Neural TTS siap digunakan.");
      } else {
        const latestLine = outputTail
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .at(-1);
        finish(
          "failed",
          latestLine
            ? `Setup TTS gagal: ${latestLine.slice(-400)}`
            : `Setup TTS gagal (kode keluar ${code ?? "tidak diketahui"}).`,
        );
      }
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Tidak dapat memulai setup Neural TTS.";
    globalThis.__eduvisTtsSetupStatus = { state: "failed", message };
    throw new Error(message);
  }

  return getTtsSetupStatus();
}

function isSameOriginRequest(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function hasSherpaOnnxRuntime(pythonExecutable: string | null): Promise<boolean> {
  if (!pythonExecutable) return false;
  try {
    const { stdout } = await execFileAsync(
      pythonExecutable,
      [
        "-c",
        "import importlib.util; print('1' if importlib.util.find_spec('sherpa_onnx') is not None else '0')",
      ],
      { timeout: 5_000 },
    );
    return stdout.trim() === "1";
  } catch (error) {
    console.warn("[voice] Could not inspect the local sherpa-onnx runtime:", error);
    return false;
  }
}

const DEFAULT_VOICE_URLS = [`http://127.0.0.1:${LOCAL_TTS_PORT}`];
const LOCAL_VITS_MODEL_SPEAKERS = new Set([
  "gadis",
  "ardi",
  "wibowo",
  "citra",
  "bimo",
  "sari",
  "dimas",
  "bayu",
  "tari",
  "JV-00264",
  "SU-00060",
  "orator",
  "jokowi",
  "prabowo",
  "lala",
  "kiki",
  "mimi",
  "dewi",
]);
const LOCAL_ONNX_SPEAKERS = new Set(["piper-news", "mengetik-id", "mengetik-pria"]);
const NEURAL_TTS_STARTUP_TIMEOUT_MS = 120_000;

const LIVE_NEURAL_SPEAKERS = new Set([...LOCAL_VITS_MODEL_SPEAKERS, ...LOCAL_ONNX_SPEAKERS]);
const BUNDLED_NEURAL_SPEAKERS: LocalSpeakerOption[] = [
  { id: "gemma4:gadis", name: "Gadis — Perempuan Merdu & Elegan (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara perempuan merdu, artikulatif, dan anggun." },
  { id: "gemma4:ardi", name: "Ardi — Pria Lembut & Bersahabat (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara laki-laki hangat, santai, dan bersahabat." },
  { id: "gemma4:wibowo", name: "Wibowo — Pria Dewasa & Berwibawa (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara berat, karismatik, cocok untuk pidato dan narasi formal." },
  { id: "gemma4:citra", name: "Citra — Perempuan Ceria & Ekspresif (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara wanita muda yang lincah, ekspresif, dan ceria." },
  { id: "gemma4:bimo", name: "Bimo — Narator Dokumenter & Tegas (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Vokal narator dokumenter dengan artikulasi tegas dan dalam." },
  { id: "gemma4:sari", name: "Sari — Pengajar Lembut & Artikulatif (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Vokal guru instruktur yang sabar, lembut, dan jelas." },
  { id: "gemma4:dimas", name: "Dimas — Pemuda Santai & Kasual (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Gaya bicara santai sehari-hari, santai dan modern." },
  { id: "gemma4:bayu", name: "Bayu — Pemuda Cerdas & Enerjik (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Intonasi cerdas, optimis, dan bersemangat." },
  { id: "gemma4:tari", name: "Tari — Gadis Remaja & Ramah (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara cerah, berseri-seri, dan penuh kehangatan." },
  { id: "gemma4:JV-00264", name: "Juminten — Logat Jawa Medok Autentik (JV)", engine: "gemma4-neural", lang: "jv-ID", desc: "Dialek Jawa medok yang khas, ramah, dan bersahaja." },
  { id: "gemma4:SU-00060", name: "Asep — Logat Sunda Akang Ramah (SU)", engine: "gemma4-neural", lang: "su-ID", desc: "Dialek Sunda akrab, luwes, dan bersahabat." },
  { id: "gemma4:orator", name: "Orator — Karismatik, Tegas & Menggelegar (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Tiruan vokal orasi tegas, karismatik, berapi-api, dan berwibawa tinggi." },
  { id: "gemma4:jokowi", name: "Jokowi — RVC Neural 40kHz Asli (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Kloning vokal autentik berbasis model RVC neural 40kHz." },
  { id: "gemma4:prabowo", name: "Prabowo — RVC Neural 32kHz Asli (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Kloning vokal autentik berbasis model RVC v2 neural 32kHz." },
  { id: "gemma4:lala", name: "Lala — Anak Perempuan Lucu & Imut (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara anak perempuan ceria, imut, menggemaskan, nada tinggi manis." },
  { id: "gemma4:kiki", name: "Kiki — Bocah Laki-laki Ceria & Enerjik (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara bocah laki-laki polos, ceria, enerjik, penuh rasa ingin tahu." },
  { id: "gemma4:mimi", name: "Mimi — Balita Gemas & Manis (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara si kecil balita lucu yang menggemaskan, lembut, dan manja." },
  { id: "gemma4:dewi", name: "Dewi — Narator Audiobook & Puitis (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Vokal narator audiobook lembut, hangat, puitis, dan penuh penghayatan rasa." },
  { id: "gemma4:piper-news", name: "News TTS — Narator Berita Piper (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara lokal Piper ONNX (ringan & cepat <1 dtk)." },
  { id: "gemma4:mengetik-id", name: "Mengetik — Pocket TTS ONNX Wanita (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara wanita lokal Mengetik (24kHz)." },
  { id: "gemma4:mengetik-pria", name: "Mengetik — Pocket TTS ONNX Pria (ID)", engine: "gemma4-neural", lang: "id-ID", desc: "Suara pria lokal Mengetik (24kHz)." },
];

const VITS_CORE_FILES = [
  "models/tts_indonesia/checkpoint_1260000-inference.pth",
  "TTS-Indonesia-Gratis/config.json",
  "TTS-Indonesia-Gratis/g2p_id/data/speakers.pth",
  "TTS-Indonesia-Gratis/g2p_id/model/bert_pron.onnx",
];

function getBundledNeuralSpeakers(): LocalSpeakerOption[] {
  const vitsReady = VITS_CORE_FILES.every((file) => fs.existsSync(path.join(LOCAL_TTS_DIR, file)));
  const onnxFiles: Record<string, string[]> = {
    "piper-news": [
      "models/piper/id_ID-news_tts-medium-q8.onnx",
      "models/piper/id_ID-news_tts-medium-q8.onnx.json",
    ],
    "mengetik-id": [
      "models/mengetik_voice_id_onnx/bundle.json",
      "models/mengetik_voice_id_onnx/voices/female_id.wav",
    ],
    "mengetik-pria": [
      "models/mengetik_voice_id_onnx/bundle.json",
      "models/mengetik_voice_id_onnx/voices/male_id.wav",
    ],
  };

  return BUNDLED_NEURAL_SPEAKERS.filter((speaker) => {
    const rawId = speaker.id.slice("gemma4:".length);
    if (LOCAL_VITS_MODEL_SPEAKERS.has(rawId)) return vitsReady;
    return (onnxFiles[rawId] ?? []).every((file) => fs.existsSync(path.join(LOCAL_TTS_DIR, file)));
  });
}

declare global {
  var __eduvisManagedTtsProc: ChildProcess | undefined;
  var __eduvisTtsIdleTimer: NodeJS.Timeout | undefined;
  var __eduvisTtsActiveRequests: number | undefined;
  var __eduvisTtsStopPromise: Promise<void> | undefined;
  var __eduvisTtsStartPromise: Promise<void> | undefined;
  var __eduvisTtsLock: Promise<unknown> | undefined;
}

export interface LocalSpeakerOption {
  id: string;
  name: string;
  engine: "gemma4-neural" | "macos-say" | "browser";
  lang: string;
  desc?: string;
}

const MACOS_BUILTIN_VOICES: LocalSpeakerOption[] =
  process.platform === "darwin"
    ? [
        {
          id: "macos:Damayanti",
          name: "Damayanti — Offline macOS (ID)",
          engine: "macos-say",
          lang: "id-ID",
          desc: "Suara lokal bawaan macOS, sangat cepat & 100% offline.",
        },
        {
          id: "macos:Samantha",
          name: "Samantha — Offline macOS (EN)",
          engine: "macos-say",
          lang: "en-US",
          desc: "Suara lokal Bahasa Inggris bawaan macOS.",
        },
      ]
    : [];

const BROWSER_FALLBACK_VOICE: LocalSpeakerOption = {
  id: "browser:default",
  name: "Web Speech Browser (Lokal)",
  engine: "browser",
  lang: "id-ID",
  desc: "Fallback speechSynthesis bawaan browser.",
};

async function probeNeuralTtsServer(): Promise<{
  online: boolean;
  baseURL: string;
  health?: Record<string, unknown>;
  speakers: LocalSpeakerOption[];
}> {
  for (const baseURL of DEFAULT_VOICE_URLS) {
    try {
      const healthRes = await fetch(`${baseURL}/api/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(1200),
      });
      if (!healthRes.ok) continue;
      const health = (await healthRes.json()) as Record<string, unknown>;

      let speakers: LocalSpeakerOption[] = [];
      try {
        const spRes = await fetch(`${baseURL}/api/speakers`, {
          cache: "no-store",
          signal: AbortSignal.timeout(1500),
        });
        if (spRes.ok) {
          const rawList = (await spRes.json()) as Array<{
            id?: string;
            name?: string;
            lang?: string;
            desc?: string;
            engine?: string;
          }>;
          // Exclude cloud edge-tts voices to keep 100% local offline
          speakers = rawList
            .filter(
              (s) =>
                s.id &&
                LIVE_NEURAL_SPEAKERS.has(s.id) &&
                (s.id === "piper-news"
                  ? health.piper_model_ready === true
                  : s.id.startsWith("mengetik-")
                    ? health.mengetik_model_ready === true
                    : health.model_ready === true && health.vits_runtime_ready === true),
            )
            .map((s) => ({
              id: `gemma4:${s.id!}`,
              name: s.name || s.id!,
              engine: "gemma4-neural" as const,
              lang: s.lang || "id-ID",
              desc: s.desc,
            }));
        }
      } catch {
        speakers = getBundledNeuralSpeakers();
      }

      return { online: true, baseURL, health, speakers };
    } catch {
      // try next candidate
    }
  }

  return {
    online: false,
    baseURL: DEFAULT_VOICE_URLS[0]!,
    speakers: [],
  };
}

function withTtsLock<T>(task: () => Promise<T>): Promise<T> {
  const releaseLock = async () => {
    globalThis.__eduvisTtsLock = undefined;
  };
  const previous = globalThis.__eduvisTtsLock;
  const acquire = (previous ?? Promise.resolve()).then(() => task()).finally(releaseLock);
  globalThis.__eduvisTtsLock = acquire;
  return acquire;
}

async function ensureNeuralTtsProcess(): Promise<void> {
  await withTtsLock(async (): Promise<void> => {
    if (globalThis.__eduvisTtsStartPromise) {
      return globalThis.__eduvisTtsStartPromise;
    }

    const startTask = (async () => {
      if (globalThis.__eduvisTtsStopPromise) {
        await globalThis.__eduvisTtsStopPromise;
      }

      const existing = await probeNeuralTtsServer();
      if (globalThis.__eduvisTtsStopPromise) {
        await globalThis.__eduvisTtsStopPromise;
      } else if (existing.online) {
        return;
      }

      const recheck = await probeNeuralTtsServer();
      if (recheck.online) return;

      const ttsPython = resolveTtsPythonExecutable();
      if (!fs.existsSync(LOCAL_TTS_SCRIPT) || !ttsPython) {
        throw new Error(
          `Runtime Neural TTS lokal belum disiapkan. Jalankan "python3.11 scripts/setup_local_tts.py" dari workspace ${process.cwd()}.`,
        );
      }

      if (!globalThis.__eduvisManagedTtsProc || globalThis.__eduvisManagedTtsProc.exitCode !== null) {
        const ttsEnv: NodeJS.ProcessEnv = {
          ...process.env,
          EDUVIS_TTS_PORT: String(LOCAL_TTS_PORT),
          PYTHONDONTWRITEBYTECODE: "1",
          EDUVIS_TTS_DATA_DIR: LOCAL_TTS_DIR,
        };
        if (process.env.EDUVIS_TTS_PYTHONHOME) {
          ttsEnv.PYTHONHOME = process.env.EDUVIS_TTS_PYTHONHOME;
        }
        if (process.env.EDUVIS_TTS_PYTHONPATH) {
          ttsEnv.PYTHONPATH = process.env.EDUVIS_TTS_PYTHONPATH;
        }
        const child = spawn(/*turbopackIgnore: true*/ ttsPython, [LOCAL_TTS_SCRIPT], {
          cwd: LOCAL_TTS_DIR,
          env: ttsEnv,
          stdio: "ignore",
          detached: true,
        });
        child.unref();
        globalThis.__eduvisManagedTtsProc = child;
        child.once("exit", () => {
          if (globalThis.__eduvisManagedTtsProc === child) {
            globalThis.__eduvisManagedTtsProc = undefined;
          }
        });
      }
    })().finally(() => {
      if (globalThis.__eduvisTtsStartPromise === startTask) {
        globalThis.__eduvisTtsStartPromise = undefined;
      }
    });

    globalThis.__eduvisTtsStartPromise = startTask;
    return startTask;
  });
}

function acquireNeuralTtsRequest(): () => void {
  if (globalThis.__eduvisTtsIdleTimer) {
    clearTimeout(globalThis.__eduvisTtsIdleTimer);
    globalThis.__eduvisTtsIdleTimer = undefined;
  }
  globalThis.__eduvisTtsActiveRequests = (globalThis.__eduvisTtsActiveRequests ?? 0) + 1;
  let released = false;

  return () => {
    if (released) return;
    released = true;
    globalThis.__eduvisTtsActiveRequests = Math.max(
      0,
      (globalThis.__eduvisTtsActiveRequests ?? 1) - 1,
    );
    if (globalThis.__eduvisTtsActiveRequests > 0) return;

    const child = globalThis.__eduvisManagedTtsProc;
    if (!child || child.exitCode !== null) return;

    globalThis.__eduvisTtsIdleTimer = setTimeout(() => {
      globalThis.__eduvisTtsIdleTimer = undefined;
      if (
        globalThis.__eduvisTtsActiveRequests !== 0 ||
        globalThis.__eduvisManagedTtsProc !== child ||
        child.exitCode !== null
      ) {
        return;
      }

      let resolveStop!: () => void;
      const stopPromise = new Promise<void>((resolve) => {
        resolveStop = resolve;
      });
      globalThis.__eduvisTtsStopPromise = stopPromise;
      child.once("exit", () => {
        if (globalThis.__eduvisManagedTtsProc === child) {
          globalThis.__eduvisManagedTtsProc = undefined;
        }
        if (globalThis.__eduvisTtsStopPromise === stopPromise) {
          globalThis.__eduvisTtsStopPromise = undefined;
        }
        resolveStop();
      });
      if (!child.kill("SIGTERM")) {
        globalThis.__eduvisTtsStopPromise = undefined;
        resolveStop();
      }
    }, LOCAL_TTS_IDLE_TIMEOUT_MS);
    globalThis.__eduvisTtsIdleTimer.unref();
  };
}

async function waitForNeuralTtsReady(requireVits: boolean, signal?: AbortSignal) {
  const deadline = Date.now() + NEURAL_TTS_STARTUP_TIMEOUT_MS;
  let latest = await probeNeuralTtsServer();

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      throw new DOMException("Permintaan TTS dibatalkan.", "AbortError");
    }
    if (latest.online) {
      if (!requireVits) return latest;
      if (latest.health?.vits_runtime_ready !== true) {
        throw new Error("Runtime VITS belum siap. Jalankan ulang scripts/setup_local_tts.py.");
      }
      if (latest.health?.synthesizer_ready === true) return latest;
      if (latest.health?.synthesizer_loading === false) {
        throw new Error("Model VITS gagal dimuat. Periksa log server TTS lokal.");
      }
    }
    await new Promise<void>((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const onAbort = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, 750);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    if (signal?.aborted) {
      throw new DOMException("Permintaan TTS dibatalkan.", "AbortError");
    }
    latest = await probeNeuralTtsServer();
  }

  throw new Error("Model VITS masih memuat. Tunggu sebentar lalu coba lagi.");
}

async function synthesizeWithMacosSay(text: string, voiceName: string, speed: number): Promise<Buffer> {
  if (process.platform !== "darwin") {
    throw new Error("macOS native TTS hanya tersedia di macOS.");
  }
  const safeVoice = /^[A-Za-z0-9 _-]+$/.test(voiceName) ? voiceName : "Damayanti";
  const rateWpm = Math.round(Math.min(300, Math.max(110, 185 * speed)));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "eduvis-say-"));
  const aiffPath = path.join(tmpDir, "out.aiff");
  const wavPath = path.join(tmpDir, "out.wav");

  try {
    await execFileAsync("/usr/bin/say", [
      "-v",
      safeVoice,
      "-r",
      String(rateWpm),
      "-o",
      aiffPath,
      text.slice(0, 1200),
    ]);
    await execFileAsync("/usr/bin/afconvert", [
      "-f",
      "WAVE",
      "-d",
      "LEI16@22050",
      aiffPath,
      wavPath,
    ]);
    return fs.readFileSync(wavPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("action") === "setup-status") {
    return Response.json(getTtsSetupStatus());
  }

  const neural = await probeNeuralTtsServer();
  const ttsPython = resolveTtsPythonExecutable();
  const canLaunchNeural = fs.existsSync(LOCAL_TTS_SCRIPT);
  const setupRequired = canLaunchNeural && !isTtsRuntimeReady();
  const neuralSpeakers = neural.online ? neural.speakers : getBundledNeuralSpeakers();
  const asrModelReady = fs.existsSync(path.join(LOCAL_TTS_DIR, "models/asr_id_onnx/tokens.txt"));
  const reportedAsrRuntimeReady = neural.health?.asr_runtime_ready;
  const asrRuntimeReady =
    reportedAsrRuntimeReady === true ||
    (reportedAsrRuntimeReady !== false &&
      (neural.health?.asr_engine_ready === true ||
        (canLaunchNeural && (await hasSherpaOnnxRuntime(ttsPython)))));
  const asrAvailable = asrModelReady && asrRuntimeReady;
  const asrError = !asrModelReady
    ? "Model ASR lokal tidak ditemukan. Pastikan model di tts_engine/models/asr_id_onnx tersedia."
    : !asrRuntimeReady
      ? "Runtime ASR sherpa-onnx belum tersedia. Jalankan python3.11 scripts/setup_local_tts.py, lalu mulai ulang aplikasi."
      : null;

  const voices: LocalSpeakerOption[] = [
    ...neuralSpeakers,
    ...MACOS_BUILTIN_VOICES,
    BROWSER_FALLBACK_VOICE,
  ];

  // Pick best available 100% local voice by default
  const preferredDefault =
    neuralSpeakers.find((v) => v.id === "gemma4:citra")?.id ??
    neuralSpeakers.find((v) => v.id === "gemma4:ardi")?.id ??
    neuralSpeakers.find((v) => v.id === "gemma4:wibowo")?.id ??
    neuralSpeakers.find((v) => v.id === "gemma4:gadis")?.id ??
    neuralSpeakers.find((v) => v.id === "gemma4:piper-news")?.id ??
    neuralSpeakers.find((v) => v.id === "gemma4:mengetik-id")?.id ??
    neuralSpeakers[0]?.id ??
    MACOS_BUILTIN_VOICES[0]?.id ??
    BROWSER_FALLBACK_VOICE.id;

  return Response.json({
    localVoiceOnline: neural.online,
    macosSayAvailable: process.platform === "darwin",
    canLaunchNeural,
    setupRequired,
    asrAvailable,
    asrError,
    baseURL: neural.baseURL,
    health: neural.health ?? null,
    defaultVoiceId: preferredDefault,
    voices,
  });
}

export async function POST(req: NextRequest) {
  const action = req.nextUrl.searchParams.get("action");

  if (action === "setup") {
    if (!isSameOriginRequest(req)) {
      return Response.json({ error: { message: "Permintaan setup tidak diizinkan." } }, { status: 403 });
    }
    let body: { consent?: boolean };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
    }
    if (body.consent !== true) {
      return Response.json(
        { error: { message: "Persetujuan unduhan dan lisensi diperlukan." } },
        { status: 400 },
      );
    }
    try {
      const status = startTtsSetup();
      return Response.json({ ok: true, status }, { status: status.state === "completed" ? 200 : 202 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gagal memulai setup Neural TTS.";
      return Response.json({ error: { message } }, { status: 503 });
    }
  }

  if (action === "start") {
    if (!isTtsRuntimeReady()) {
      return Response.json(
        { error: { message: "Neural TTS belum dipasang. Setujui setup sebelum mengaktifkannya." } },
        { status: 503 },
      );
    }
    const release = acquireNeuralTtsRequest();
    try {
      await ensureNeuralTtsProcess();
      const neural = await waitForNeuralTtsReady(true, req.signal);
      return Response.json({
        ok: true,
        baseURL: neural.baseURL,
        voices: neural.speakers,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gagal menyalakan Neural TTS lokal.";
      const status = message.includes("belum disiapkan") || message.includes("Runtime VITS") ? 503 : 504;
      return Response.json({ error: { message } }, { status });
    } finally {
      release();
    }
  }

  if (action === "tts") {
    let body: {
      text?: string;
      voiceId?: string;
      style?: string;
      speed?: number;
      engine?: string;
      apiKeys?: unknown;
      geminiVoiceId?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return Response.json({ error: { message: "Body JSON tidak valid." } }, { status: 400 });
    }

    const text = (body.text ?? "").trim();
    if (!text) {
      return Response.json({ error: { message: "Teks untuk TTS kosong." } }, { status: 400 });
    }

    const ttsStart = performance.now();
    const voiceId = (body.voiceId ?? "").trim();
    const speed =
      typeof body.speed === "number" && Number.isFinite(body.speed)
        ? Math.min(1.6, Math.max(0.7, body.speed))
        : 1.0;
    const style = (body.style ?? "natural").trim() || "natural";
    let geminiFallbackReason: string | null = null;

    if (body.engine === "gemini-online") {
      const apiKeys = Array.isArray(body.apiKeys)
        ? [...new Set(body.apiKeys.filter((key): key is string => typeof key === "string")
            .map((key) => key.trim())
            .filter(Boolean))]
        : [];
      if (apiKeys.length === 0) {
        return Response.json(
          { error: { message: "Tambahkan API key Gemini TTS di Pengaturan." } },
          { status: 400 },
        );
      }
      if (apiKeys.length > GEMINI_TTS_MAX_API_KEYS) {
        return Response.json(
          { error: { message: `Maksimal ${GEMINI_TTS_MAX_API_KEYS} API key Gemini TTS.` } },
          { status: 400 },
        );
      }

      try {
        const result = await geminiTtsKeyRotator.synthesize({
          apiKeys,
          text,
          voiceId: (body.geminiVoiceId ?? "Kore").trim(),
          style: mapStyleForEngine(style, "gemini"),
          speed,
          signal: req.signal,
        });
        const wav = Buffer.from(result.audioBase64, "base64");
        if (
          wav.length < 44 ||
          wav.toString("ascii", 0, 4) !== "RIFF" ||
          wav.toString("ascii", 8, 12) !== "WAVE"
        ) {
          throw new GeminiTtsError("Gemini TTS mengembalikan file audio yang tidak valid.");
        }
        return new Response(new Uint8Array(wav), {
          headers: {
            "Content-Type": "audio/wav",
            "Content-Length": String(wav.byteLength),
            "Cache-Control": "no-store",
            "X-TTS-Engine": "gemini-online",
            "X-TTS-Voice": (body.geminiVoiceId ?? "Kore").trim(),
            "X-TTS-Latency-Ms": String(Math.round(performance.now() - ttsStart)),
          },
        });
      } catch (error) {
        if (req.signal.aborted) {
          return new Response(null, { status: 499 });
        }
        geminiFallbackReason =
          error instanceof Error ? error.message : "Gemini TTS gagal.";
      }
    }

    const withFallbackMessage = (message: string) =>
      geminiFallbackReason
        ? `Gemini TTS gagal (${geminiFallbackReason}); fallback TTS lokal juga gagal: ${message}`
        : message;
    const fallbackHeaders: Record<string, string> = geminiFallbackReason
      ? { "X-TTS-Fallback": "gemini-online" }
      : {};

    let effectiveVoiceId = voiceId;
    if (
      effectiveVoiceId.startsWith("gemini:") ||
      (geminiFallbackReason && (!effectiveVoiceId || effectiveVoiceId.startsWith("browser:")))
    ) {
      const bundled = getBundledNeuralSpeakers();
      effectiveVoiceId =
        bundled.find((v) => v.id === "gemma4:piper-news")?.id ??
        bundled[0]?.id ??
        (process.platform === "darwin" ? "macos:Damayanti" : "");
    }

    if (effectiveVoiceId.startsWith("browser:") && body.engine !== "gemini-online") {
      return Response.json(
        {
          error: {
            message:
              "Suara browser (Web Speech) dijalankan langsung di sisi klien, bukan melalui endpoint TTS server.",
          },
        },
        { status: 400 },
      );
    }

    // Keep an explicitly selected local neural voice on the neural engine; never silently substitute macOS speech.
    if (effectiveVoiceId.startsWith("gemma4:") || !effectiveVoiceId) {
      const speaker = effectiveVoiceId.startsWith("gemma4:")
        ? effectiveVoiceId.slice("gemma4:".length)
        : "citra";
      const release = acquireNeuralTtsRequest();
      let handoffToStream = false;
      try {
        await ensureNeuralTtsProcess();
        const neural = await waitForNeuralTtsReady(LOCAL_VITS_MODEL_SPEAKERS.has(speaker), req.signal);
        const upstream = await fetch(`${neural.baseURL}/api/tts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            speaker,
            engine: "local",
            style: mapStyleForEngine(style, "local"),
            speed,
          }),
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(90_000)]),
        });
        if (!upstream.ok || !upstream.body) {
          const detail = (await upstream.text()).trim().slice(0, 400);
          return Response.json(
            {
              error: {
                message: withFallbackMessage(
                  `Sintesis suara ${speaker} gagal (HTTP ${upstream.status}). ${detail}`,
                ),
              },
            },
            { status: 502 },
          );
        }

        const reader = upstream.body.getReader();
        const managedBody = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await reader.read();
              if (done) {
                release();
                controller.close();
                return;
              }
              if (value) controller.enqueue(value);
            } catch (err) {
              release();
              controller.error(err);
            }
          },
          async cancel(reason) {
            release();
            try {
              await reader.cancel(reason);
            } catch {
              // ignore
            }
          },
        });
        handoffToStream = true;

        return new Response(managedBody, {
          headers: {
            "Content-Type": upstream.headers.get("content-type") || "audio/wav",
            "Cache-Control": "no-store",
            "X-TTS-Engine": "local-neural",
            "X-TTS-Voice": `gemma4:${speaker}`,
            "X-TTS-Latency-Ms": String(Math.round(performance.now() - ttsStart)),
            ...fallbackHeaders,
          },
        });
      } catch (error) {
        return Response.json(
          {
            error: {
              message: withFallbackMessage(
                error instanceof Error ? error.message : "Gagal menjalankan Neural TTS lokal.",
              ),
            },
          },
          { status: 503 },
        );
      } finally {
        if (!handoffToStream) {
          release();
        }
      }
    }

    // Route 2: macOS Native Offline Speech Engine (`say` -> WAV)
    if (process.platform === "darwin") {
      try {
        const macVoice = effectiveVoiceId.startsWith("macos:")
          ? effectiveVoiceId.slice("macos:".length)
          : "Damayanti";
        const wav = await synthesizeWithMacosSay(text, macVoice, speed);
        return new Response(new Uint8Array(wav), {
          headers: {
            "Content-Type": "audio/wav",
            "Content-Length": String(wav.byteLength),
            "Cache-Control": "no-store",
            "X-TTS-Engine": "macos-say",
            ...fallbackHeaders,
          },
        });
      } catch (err) {
        return Response.json(
          {
            error: {
              message: withFallbackMessage(
                err instanceof Error ? err.message : "Gagal mensintesis suara lokal macOS.",
              ),
            },
          },
          { status: 500 },
        );
      }
    }

    return Response.json(
      {
        error: {
          message: withFallbackMessage("Engine TTS lokal tidak tersedia di server."),
        },
      },
      { status: 503 },
    );
  }

  if (action === "stt") {
    const release = acquireNeuralTtsRequest();
    try {
      await ensureNeuralTtsProcess();
      const neural = await waitForNeuralTtsReady(false, req.signal);
      const raw = await req.arrayBuffer();
      if (raw.byteLength === 0) {
        return Response.json({ error: { message: "Audio kosong." } }, { status: 400 });
      }
      if (raw.byteLength > 25 * 1024 * 1024) {
        return Response.json({ error: { message: "Ukuran audio melebihi batas 25 MB." } }, { status: 413 });
      }
      const upstream = await fetch(`${neural.baseURL}/api/stt`, {
        method: "POST",
        headers: {
          "Content-Type": req.headers.get("content-type") || "audio/wav",
        },
        body: raw,
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(90_000)]),
      });
      const data = await upstream.text();
      return new Response(data, {
        status: upstream.status,
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      return Response.json(
        {
          error: {
            message: error instanceof Error
              ? error.message
              : "Gagal meneruskan audio ke server ASR lokal.",
          },
        },
        { status: 503 },
      );
    } finally {
      release();
    }
  }

  return Response.json(
    { error: { message: "Action tidak dikenal (gunakan start, tts, atau stt)." } },
    { status: 400 },
  );
}
