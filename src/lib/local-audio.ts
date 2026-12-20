import { buildTtsRequestPayload, clampTtsSpeed } from "./tts-preferences";

/**
 * 100% Local Audio Utilities:
 * 1) Pure JS 16kHz Mono PCM WAV recorder -> POST /api/voice?action=stt (Offline Sherpa-ONNX Indonesian ASR)
 * 2) Streaming Sentence-by-Sentence Local TTS Queue -> POST /api/voice?action=tts (Piper / Mengetik / macOS Say / Gemini)
 */

const SILENT_WAV_DATA_URL =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export function getSecureLanHint(): string | null {
  if (typeof window === "undefined") return null;
  if (window.isSecureContext) return null;
  const host = window.location.hostname;
  if (window.location.protocol === "http:" && host !== "localhost" && host !== "127.0.0.1") {
    return `Buka lewat HTTPS LAN (https://${host}:3443) agar browser mengizinkan akses kamera, mikrofon, dan berbagi layar.`;
  }
  return null;
}

export type MediaCaptureDevice = "microphone" | "camera" | "screen";

export function getMediaCaptureErrorMessage(
  error: unknown,
  device: MediaCaptureDevice,
): string {
  const name = error instanceof Error ? error.name : "";
  const label = device === "screen" ? "berbagi layar" : device === "camera" ? "kamera" : "mikrofon";

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return device === "microphone"
      ? "Izin mikrofon ditolak. Aktifkan izin mikrofon untuk situs ini atau gunakan input teks."
      : `Izin ${label} ditolak atau dibatalkan.`;
  }
  if (name === "NotFoundError") {
    return device === "microphone"
      ? "Mikrofon tidak ditemukan. Periksa perangkat, atau gunakan input teks."
      : `${device === "camera" ? "Kamera" : "Sumber"} tidak ditemukan.`;
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return `${label[0]?.toUpperCase()}${label.slice(1)} sedang dipakai aplikasi lain atau tidak dapat dibuka.`;
  }
  if (error instanceof Error && error.message.trim()) {
    return `Gagal mengaktifkan ${label}: ${error.message}`;
  }
  return `Gagal mengaktifkan ${label}.`;
}

export function stopBrowserSpeech(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function speakWithBrowserSpeech(text: string, rate = 1.0): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      resolve();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "id-ID";
      u.rate = rate;
      const voices = window.speechSynthesis.getVoices();
      const idVoice = voices.find((v) => v.lang.toLowerCase().startsWith("id"));
      if (idVoice) u.voice = idVoice;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      window.speechSynthesis.speak(u);
    } catch {
      resolve();
    }
  });
}

function downsampleTo16k(samples: Float32Array, inputRate: number): Float32Array {
  const targetRate = 16000;
  if (inputRate === targetRate) return samples;
  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.round(samples.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < samples.length; i++) {
      accum += samples[i] ?? 0;
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function encodePcm16Wav(samples: Float32Array, sampleRate = 16000): Blob {
  const pcm = downsampleTo16k(samples, sampleRate);
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 16000, true); // sample rate
  view.setUint32(28, 16000 * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export interface OfflineMicSession {
  stop: () => Promise<Blob>;
  cancel: () => void;
}

export interface OfflineMicOptions {
  onLevel?: (rms: number) => void;
  onSpeechStart?: () => void;
  onSilenceAutoStop?: () => void;
  onMaxDuration?: () => void;
  silenceMs?: number;
  minSpeechMs?: number;
  maxRecordingMs?: number;
}

export class SpeechEndpointDetector {
  private noiseFloor = 0.002;
  private candidateStartedAt: number | null = null;
  private speechStartedAt: number | null = null;
  private lastSpeechAt = 0;

  constructor(
    private readonly silenceMs = 850,
    private readonly minSpeechMs = 150,
  ) {}

  get hasSpeechStarted(): boolean {
    return this.speechStartedAt !== null;
  }

  update(rms: number, now: number): boolean {
    const level = Number.isFinite(rms) ? Math.max(0, rms) : 0;
    const onsetThreshold = Math.min(0.022, Math.max(0.0065, this.noiseFloor * 2.2));

    if (this.speechStartedAt === null) {
      if (level >= onsetThreshold) {
        this.candidateStartedAt ??= now;
        if (now - this.candidateStartedAt >= 80) {
          this.speechStartedAt = this.candidateStartedAt;
          this.lastSpeechAt = now;
        }
      } else {
        this.candidateStartedAt = null;
        this.noiseFloor = Math.min(
          0.02,
          Math.max(0.001, this.noiseFloor * 0.92 + level * 0.08),
        );
      }
      return false;
    }

    const continuationThreshold = Math.max(0.0035, this.noiseFloor * 1.35);
    if (level >= continuationThreshold) {
      this.lastSpeechAt = now;
      return false;
    }
    if (now - this.lastSpeechAt < this.silenceMs) return false;

    const speechDuration = this.lastSpeechAt - this.speechStartedAt;
    this.candidateStartedAt = null;
    this.speechStartedAt = null;
    this.lastSpeechAt = 0;
    return speechDuration >= this.minSpeechMs;
  }
}

export async function startOfflineMicRecording(
  options: OfflineMicOptions = {},
): Promise<OfflineMicSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    const hint = getSecureLanHint();
    throw new Error(
      hint ?? "Akses mikrofon tidak tersedia di browser ini (gunakan HTTPS atau localhost).",
    );
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const AudioCtx =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("Perekaman audio tidak didukung browser ini.");
  }
  let audioCtx: AudioContext;
  try {
    audioCtx = new AudioCtx();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }
  let source: MediaStreamAudioSourceNode;
  let silentSink: GainNode;
  try {
    source = audioCtx.createMediaStreamSource(stream);
    silentSink = audioCtx.createGain();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    void audioCtx.close().catch((closeError: unknown) => {
      console.error("Failed to close microphone audio context:", closeError);
    });
    throw error;
  }
  let scriptProcessor: ScriptProcessorNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  const chunks: Float32Array[] = [];
  const silenceMs = options.silenceMs ?? 850;
  const minSpeechMs = options.minSpeechMs ?? 150;
  const maxRecordingMs = options.maxRecordingMs;
  const speechEndpoint = new SpeechEndpointDetector(silenceMs, minSpeechMs);
  let autoStopped = false;
  let closed = false;
  let stopPromise: Promise<Blob> | null = null;
  let flushResolver: (() => void) | null = null;
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  let sourceConnected = false;
  let processorConnected = false;
  let silentSinkConnected = false;

  const processSamples = (samples: Float32Array) => {
    if (closed) return;
    const input = new Float32Array(samples);
    chunks.push(input);
    let sqSum = 0;
    for (let i = 0; i < input.length; i++) {
      const s = input[i]!;
      sqSum += s * s;
    }
    const rms = Math.sqrt(sqSum / Math.max(1, input.length));
    options.onLevel?.(rms);

    if (!autoStopped && (options.onSpeechStart || options.onSilenceAutoStop)) {
      const hadSpeech = speechEndpoint.hasSpeechStarted;
      const ended = speechEndpoint.update(rms, performance.now());
      if (!hadSpeech && speechEndpoint.hasSpeechStarted) options.onSpeechStart?.();
      if (options.onSilenceAutoStop && ended) {
        autoStopped = true;
        options.onSilenceAutoStop();
      }
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (maxDurationTimer !== null) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    flushResolver?.();
    flushResolver = null;
    const disconnectNode = (node: AudioNode | null, connected: boolean) => {
      if (!node || !connected) return;
      try {
        node.disconnect();
      } catch (error) {
        console.error("Failed to disconnect microphone audio node:", error);
      }
    };
    disconnectNode(scriptProcessor, processorConnected && scriptProcessor !== null);
    disconnectNode(workletNode, processorConnected && workletNode !== null);
    disconnectNode(silentSink, silentSinkConnected);
    disconnectNode(source, sourceConnected);
    stream.getTracks().forEach((t) => t.stop());
    void audioCtx.close().catch((error: unknown) => {
      console.error("Failed to close microphone audio context:", error);
    });
  };

  try {
    if (audioCtx.state === "suspended") await audioCtx.resume();
    silentSink.gain.value = 0;

    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      await audioCtx.audioWorklet.addModule("/pcm-capture-worklet.js");
      workletNode = new AudioWorkletNode(audioCtx, "offline-mic-capture", {
        channelCount: 1,
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      workletNode.port.onmessage = (event: MessageEvent<{ type?: string; samples?: ArrayBuffer }>) => {
        if (event.data.type === "samples" && event.data.samples instanceof ArrayBuffer) {
          processSamples(new Float32Array(event.data.samples));
        } else if (event.data.type === "flushed") {
          flushResolver?.();
          flushResolver = null;
        }
      };
      source.connect(workletNode);
      sourceConnected = true;
      workletNode.connect(silentSink);
      processorConnected = true;
    } else {
      scriptProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
      scriptProcessor.onaudioprocess = (event) => {
        processSamples(event.inputBuffer.getChannelData(0));
      };
      source.connect(scriptProcessor);
      sourceConnected = true;
      scriptProcessor.connect(silentSink);
      processorConnected = true;
    }

    silentSink.connect(audioCtx.destination);
    silentSinkConnected = true;
  } catch (error) {
    cleanup();
    throw error;
  }

  if (maxRecordingMs && maxRecordingMs > 0 && options.onMaxDuration) {
    maxDurationTimer = setTimeout(() => {
      if (autoStopped || closed) return;
      autoStopped = true;
      options.onMaxDuration?.();
    }, maxRecordingMs);
  }

  return {
    stop: () => {
      if (stopPromise) return stopPromise;
      stopPromise = (async () => {
        const rate = audioCtx.sampleRate || 48000;
        try {
          if (workletNode && !closed) {
            await new Promise<void>((resolve, reject) => {
              const timeout = setTimeout(() => {
                flushResolver = null;
                resolve();
              }, 250);
              flushResolver = () => {
                clearTimeout(timeout);
                resolve();
              };
              try {
                workletNode?.port.postMessage({ type: "flush" });
              } catch (error) {
                clearTimeout(timeout);
                flushResolver = null;
                reject(error);
              }
            });
          }
        } finally {
          cleanup();
        }
        const totalLen = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const merged = new Float32Array(totalLen);
        let pos = 0;
        for (const chunk of chunks) {
          merged.set(chunk, pos);
          pos += chunk.length;
        }
        return encodePcm16Wav(merged, rate);
      })();
      return stopPromise;
    },
    cancel: () => {
      cleanup();
    },
  };
}

export function encodeMonoPcm16WavAtRate(samples: Float32Array, sampleRate = 22050): Blob {
  const safeRate = Math.max(8000, Math.round(sampleRate || 22050));
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function linearResampleMono(samples: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (srcRate === dstRate || samples.length === 0) return samples;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = samples[idx] ?? 0;
    const s1 = samples[Math.min(samples.length - 1, idx + 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

function parseWavToMonoFloat(buffer: ArrayBuffer): { sampleRate: number; samples: Float32Array } {
  const view = new DataView(buffer);
  if (view.byteLength < 44 || readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new Error("Format file audio bukan RIFF/WAVE yang valid.");
  }

  let audioFormat = 0;
  let numChannels = 1;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;

    if (chunkId === "fmt " && chunkSize >= 16 && payloadOffset + 16 <= view.byteLength) {
      audioFormat = view.getUint16(payloadOffset, true);
      numChannels = Math.max(1, view.getUint16(payloadOffset + 2, true));
      sampleRate = view.getUint32(payloadOffset + 4, true);
      bitsPerSample = view.getUint16(payloadOffset + 14, true);
    } else if (chunkId === "data") {
      dataOffset = payloadOffset;
      dataSize = Math.min(chunkSize, Math.max(0, view.byteLength - payloadOffset));
      break;
    }

    const paddedSize = chunkSize + (chunkSize % 2);
    if (chunkSize > view.byteLength - payloadOffset) break;
    offset = payloadOffset + paddedSize;
  }

  if (dataOffset < 0 || dataSize <= 0 || sampleRate <= 0) {
    throw new Error("Chunk data WAV tidak ditemukan atau kosong.");
  }

  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameBytes = bytesPerSample * numChannels;
  const frameCount = Math.floor(dataSize / frameBytes);
  const mono = new Float32Array(frameCount);

  if (audioFormat === 1 && bitsPerSample === 16) {
    for (let f = 0; f < frameCount; f++) {
      let sum = 0;
      const base = dataOffset + f * frameBytes;
      for (let ch = 0; ch < numChannels; ch++) {
        sum += view.getInt16(base + ch * 2, true) / 32768.0;
      }
      mono[f] = sum / numChannels;
    }
  } else if (audioFormat === 3 && bitsPerSample === 32) {
    for (let f = 0; f < frameCount; f++) {
      let sum = 0;
      const base = dataOffset + f * frameBytes;
      for (let ch = 0; ch < numChannels; ch++) {
        sum += view.getFloat32(base + ch * 4, true);
      }
      mono[f] = sum / numChannels;
    }
  } else {
    throw new Error(`Format WAV tidak didukung (format=${audioFormat}, bit=${bitsPerSample}).`);
  }

  return { sampleRate, samples: mono };
}

export async function mergeWavBlobs(blobs: Blob[], pauseMs = 280): Promise<Blob> {
  if (blobs.length === 0) {
    throw new Error("Tidak ada segmen audio WAV untuk digabungkan.");
  }

  const parsed: Array<{ sampleRate: number; samples: Float32Array }> = [];
  for (const blob of blobs) {
    const ab = await blob.arrayBuffer();
    parsed.push(parseWavToMonoFloat(ab));
  }

  const targetRate = parsed[0]!.sampleRate;
  const fadeSamples = Math.min(256, Math.round(targetRate * 0.008));
  const targetRms = 0.158; // ~ -16 dBFS consistent speech loudness

  const normalizedSegments = parsed.map((seg) => {
    const resampled =
      seg.sampleRate === targetRate
        ? new Float32Array(seg.samples)
        : new Float32Array(linearResampleMono(seg.samples, seg.sampleRate, targetRate));
    if (resampled.length === 0) return resampled;

    let sqSum = 0;
    let activeSamples = 0;
    for (let i = 0; i < resampled.length; i++) {
      const v = resampled[i]!;
      if (Math.abs(v) > 0.008) {
        sqSum += v * v;
        activeSamples++;
      }
    }
    const rms = activeSamples > 0 ? Math.sqrt(sqSum / activeSamples) : 0;
    const gain = rms > 0.01 ? Math.min(2.4, Math.max(0.5, targetRms / rms)) : 1.0;

    for (let i = 0; i < resampled.length; i++) {
      let s = resampled[i]! * gain;
      if (Math.abs(s) > 0.92) {
        s = Math.sign(s) * (0.92 + 0.08 * Math.tanh((Math.abs(s) - 0.92) / 0.08));
      }
      if (i < fadeSamples) {
        s *= i / fadeSamples;
      } else if (i >= resampled.length - fadeSamples) {
        s *= (resampled.length - 1 - i) / fadeSamples;
      }
      resampled[i] = s;
    }
    return resampled;
  });
  const pauseSamples = Math.max(0, Math.round((targetRate * Math.max(0, pauseMs)) / 1000));
  const totalSamples =
    normalizedSegments.reduce((acc, s) => acc + s.length, 0) +
    Math.max(0, normalizedSegments.length - 1) * pauseSamples;

  if (totalSamples <= 0) {
    throw new Error("Total sampel WAV kosong setelah penggabungan.");
  }

  const merged = new Float32Array(totalSamples);
  let cursor = 0;
  for (let i = 0; i < normalizedSegments.length; i++) {
    if (i > 0 && pauseSamples > 0) {
      cursor += pauseSamples;
    }
    const seg = normalizedSegments[i]!;
    merged.set(seg, cursor);
    cursor += seg.length;
  }

  return encodeMonoPcm16WavAtRate(merged, targetRate);
}

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]+`/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$[^$\n]+\$/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface QueuedTtsChunk {
  text: string;
  audioPromise?: Promise<Blob | null>;
  controller?: AbortController;
}

export class StreamingLocalTtsQueue {
  private queue: QueuedTtsChunk[] = [];
  private buffer = "";
  private activeAudio: HTMLAudioElement | null = null;
  private activeUrl: string | null = null;
  private activeControllers = new Set<AbortController>();
  private isPlaying = false;
  private stopped = false;
  private voiceId: string;
  private speed: number;
  private style: string;
  private onSpeakingChange?: (speaking: boolean) => void;
  private onQueueComplete?: () => void;
  private notifiedSpeaking = false;
  private flushRequested = false;
  private completionNotified = false;

  constructor(
    voiceId = "",
    options?: {
      speed?: number;
      style?: string;
      onSpeakingChange?: (speaking: boolean) => void;
      onQueueComplete?: () => void;
    },
  ) {
    this.voiceId = voiceId;
    this.speed = clampTtsSpeed(options?.speed ?? 1.04);
    this.style = (options?.style ?? "natural").trim() || "natural";
    this.onSpeakingChange = options?.onSpeakingChange;
    this.onQueueComplete = options?.onQueueComplete;
  }

  private setSpeakingState(speaking: boolean) {
    if (this.notifiedSpeaking === speaking) return;
    this.notifiedSpeaking = speaking;
    this.onSpeakingChange?.(speaking);
  }

  private activePlaybackCancel: (() => void) | null = null;

  private notifyQueueCompleteIfDrained() {
    if (
      this.flushRequested
      && !this.stopped
      && !this.isPlaying
      && this.queue.length === 0
      && !this.completionNotified
    ) {
      this.completionNotified = true;
      this.onQueueComplete?.();
    }
  }

  private getOrCreateAudio(): HTMLAudioElement {
    if (!this.activeAudio) {
      this.activeAudio = new Audio();
      this.activeAudio.setAttribute("playsinline", "");
    }
    return this.activeAudio;
  }

  primeAudio() {
    if (typeof window === "undefined" || this.voiceId.startsWith("browser:")) return;
    try {
      const audio = this.getOrCreateAudio();
      audio.src = SILENT_WAV_DATA_URL;
      const p = audio.play();
      if (p) {
        void p.then(() => {
          if (!this.isPlaying) audio.pause();
        }).catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  private fetchChunk(item: QueuedTtsChunk): Promise<Blob | null> {
    if (item.audioPromise) return item.audioPromise;
    const controller = new AbortController();
    item.controller = controller;
    this.activeControllers.add(controller);

    const payload = buildTtsRequestPayload({
      text: item.text,
      voiceId: this.voiceId,
      speed: this.speed,
      style: this.style,
    });

    item.audioPromise = (async () => {
      try {
        const res = await fetch("/api/voice?action=tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!res.ok || this.stopped) return null;
        const blob = await res.blob();
        return this.stopped ? null : blob;
      } catch {
        return null;
      } finally {
        this.activeControllers.delete(controller);
      }
    })();

    return item.audioPromise;
  }

  private prefetchNext() {
    if (this.stopped || this.voiceId.startsWith("browser:") || this.queue.length === 0) return;
    const upcoming = this.queue[0];
    if (upcoming && !upcoming.audioPromise) {
      void this.fetchChunk(upcoming);
    }
  }

  pushDelta(delta: string) {
    if (this.stopped || this.flushRequested || !delta) return;
    this.buffer += delta;

    // Avoid speaking while inside an open fenced code block
    const fenceCount = (this.buffer.match(/```/g) ?? []).length;
    if (fenceCount % 2 === 1) return;

    let pushed = false;
    while (true) {
      const match = this.buffer.match(/^([\s\S]*?[.!?。?!](?:\s+|$)|[\s\S]{110,}?\n)/);
      if (!match?.[1]) break;
      const sentence = cleanTextForSpeech(match[1]);
      this.buffer = this.buffer.slice(match[1].length);
      if (sentence.length >= 6) {
        this.queue.push({ text: sentence.slice(0, 420) });
        pushed = true;
      }
    }

    if (pushed) {
      this.prefetchNext();
      void this.pump();
    }
  }

  flush() {
    if (this.stopped) return;
    this.flushRequested = true;
    const rem = cleanTextForSpeech(this.buffer);
    this.buffer = "";
    if (rem.length >= 3) {
      this.queue.push({ text: rem.slice(0, 480) });
      this.prefetchNext();
      void this.pump();
    } else {
      this.notifyQueueCompleteIfDrained();
    }
  }

  stop() {
    this.stopped = true;
    for (const ctrl of this.activeControllers) {
      ctrl.abort();
    }
    this.activeControllers.clear();
    for (const item of this.queue) {
      item.controller?.abort();
    }
    this.queue = [];
    this.buffer = "";
    if (this.activePlaybackCancel) {
      const cancel = this.activePlaybackCancel;
      this.activePlaybackCancel = null;
      cancel();
    }
    if (this.activeAudio) {
      this.activeAudio.onended = null;
      this.activeAudio.onerror = null;
      this.activeAudio.pause();
      this.activeAudio.removeAttribute("src");
    }
    if (this.activeUrl) {
      URL.revokeObjectURL(this.activeUrl);
      this.activeUrl = null;
    }
    stopBrowserSpeech();
    this.isPlaying = false;
    this.setSpeakingState(false);
  }

  private async pump() {
    if (this.isPlaying || this.stopped) return;
    const next = this.queue.shift();
    if (!next) {
      this.setSpeakingState(false);
      this.notifyQueueCompleteIfDrained();
      return;
    }
    this.isPlaying = true;
    this.prefetchNext();
    try {
      if (this.voiceId.startsWith("browser:")) {
        this.setSpeakingState(true);
        await speakWithBrowserSpeech(next.text, this.speed);
        return;
      }
      const blob = await (next.audioPromise ?? this.fetchChunk(next));
      if (this.stopped) return;
      if (!blob) {
        this.setSpeakingState(true);
        await speakWithBrowserSpeech(next.text, this.speed);
        return;
      }
      const url = URL.createObjectURL(blob);
      if (this.activeUrl) {
        URL.revokeObjectURL(this.activeUrl);
      }
      this.activeUrl = url;
      const audio = this.getOrCreateAudio();
      audio.src = url;
      await new Promise<void>((resolve) => {
        let settled = false;
        const cleanup = () => {
          if (settled) return;
          settled = true;
          if (this.activePlaybackCancel === cleanup) {
            this.activePlaybackCancel = null;
          }
          audio.onplaying = null;
          audio.onended = null;
          audio.onerror = null;
          if (this.activeUrl === url) {
            URL.revokeObjectURL(url);
            this.activeUrl = null;
          }
          resolve();
        };
        this.activePlaybackCancel = cleanup;
        // Tampilkan animasi Siri tepat saat audio benar-benar mulai berbunyi, bukan saat menunggu sintesis
        audio.onplaying = () => {
          if (!this.stopped) this.setSpeakingState(true);
        };
        audio.onended = cleanup;
        audio.onerror = cleanup;
        void audio
          .play()
          .then(() => {
            if (!this.stopped) this.setSpeakingState(true);
          })
          .catch(cleanup);
      });
    } catch {
      // ignore individual chunk TTS error
    } finally {
      this.isPlaying = false;
      if (!this.stopped && this.queue.length > 0) {
        void this.pump();
      } else {
        this.setSpeakingState(false);
        this.notifyQueueCompleteIfDrained();
      }
    }
  }
}
