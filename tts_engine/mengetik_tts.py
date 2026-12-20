"""
Mengetik Pocket TTS ONNX Engine (Indonesian)
Runs `mengetik/mengetik-voice-id-onnx` (Kyutai Pocket TTS INT8 ONNX, CC-BY-4.0)
entirely offline on CPU via ONNX Runtime + SentencePiece.
"""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path

import numpy as np
import onnxruntime as ort
import scipy.io.wavfile
import scipy.signal
import sentencepiece as spm


DTYPE_MAP = {
    "float32": np.float32,
    "float16": np.float16,
    "int64": np.int64,
    "int32": np.int32,
    "bool": np.bool_,
}


class MengetikPocketTTS:
    def __init__(self, model_dir: str | Path, num_threads: int | None = None):
        self.model_dir = Path(model_dir).resolve()
        bundle_path = self.model_dir / "bundle.json"
        if not bundle_path.is_file():
            raise FileNotFoundError(f"bundle.json tidak ditemukan di {self.model_dir}")

        with bundle_path.open("r", encoding="utf-8") as f:
            self.bundle = json.load(f)

        self.sample_rate = int(self.bundle.get("sample_rate", 24000))
        self.samples_per_frame = int(self.bundle.get("samples_per_frame", 1920))
        self.frame_rate = float(self.bundle.get("frame_rate", 12.5))
        self.latent_dim = int(self.bundle.get("latent_dim", 32))
        self.cond_dim = int(self.bundle.get("conditioning_dim", 1024))
        self.default_temperature = float(self.bundle.get("default_temperature", 0.3))
        self.eos_threshold = float(self.bundle.get("eos_threshold", -5.0))
        self.lsd_steps = max(1, int(self.bundle.get("lsd_steps", 1)))
        self.insert_bos_before_voice = bool(self.bundle.get("insert_bos_before_voice", True))
        self.kv_dynamic = bool(self.bundle.get("kv_dynamic", True))
        self.flow_state_manifest = self.bundle["flow_lm_state_manifest"]
        self.mimi_state_manifest = self.bundle["mimi_state_manifest"]

        bos_file = self.bundle.get("bos_before_voice_file", "bos_before_voice.npy")
        self.bos_before_voice = np.load(self.model_dir / bos_file).astype(np.float32)

        tok_file = self.bundle.get("tokenizer_file", "tokenizer.model")
        self.sp = spm.SentencePieceProcessor()
        self.sp.load(str(self.model_dir / tok_file))

        opts = ort.SessionOptions()
        threads = num_threads or min(os.cpu_count() or 4, 4)
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

        web_files = self.bundle.get("web_files", {})
        main_file = web_files.get("flow_lm_main", "flow_lm_main_int8_dyn.onnx")
        if not (self.model_dir / main_file).is_file():
            main_file = "flow_lm_main_int8.onnx"
            self.kv_dynamic = False

        providers = ["CPUExecutionProvider"]
        self.text_cond = ort.InferenceSession(
            str(self.model_dir / web_files.get("text_conditioner", "text_conditioner.onnx")),
            opts,
            providers=providers,
        )
        self.flow_main = ort.InferenceSession(
            str(self.model_dir / main_file),
            opts,
            providers=providers,
        )
        self.flow_net = ort.InferenceSession(
            str(self.model_dir / web_files.get("flow_lm_flow", "flow_lm_flow_int8.onnx")),
            opts,
            providers=providers,
        )
        self.mimi_decoder = ort.InferenceSession(
            str(self.model_dir / web_files.get("mimi_decoder", "mimi_decoder_int8.onnx")),
            opts,
            providers=providers,
        )
        self.mimi_encoder = ort.InferenceSession(
            str(self.model_dir / web_files.get("mimi_encoder", "mimi_encoder.onnx")),
            opts,
            providers=providers,
        )

        self._flow_out_names = [o.name for o in self.flow_main.get_outputs()]
        self._mimi_out_names = [o.name for o in self.mimi_decoder.get_outputs()]
        self._voice_state_cache: dict[str, dict[str, np.ndarray]] = {}
        self._lock = threading.Lock()

    def _init_states(self, manifest: list[dict], dynamic_kv: bool = False) -> dict[str, np.ndarray]:
        states: dict[str, np.ndarray] = {}
        for item in manifest:
            dtype = DTYPE_MAP[item["dtype"]]
            shape = list(item["shape"])
            fill = item["fill"]
            if dynamic_kv and item.get("key") == "cache" and len(shape) == 5:
                shape[2] = 0
                arr = np.empty(shape, dtype=dtype)
            elif fill == "empty" or 0 in shape:
                arr = np.empty(shape, dtype=dtype)
            elif fill == "zeros":
                arr = np.zeros(shape, dtype=dtype)
            elif fill == "ones":
                arr = np.ones(shape, dtype=dtype)
            elif fill == "nan":
                arr = np.full(shape, np.nan, dtype=dtype)
            else:
                arr = np.zeros(shape, dtype=dtype)
            states[item["input_name"]] = arr
        return states

    def _clone_states(self, states: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
        return {k: v.copy() for k, v in states.items()}

    def _load_audio_24k(self, wav_path: str | Path, max_seconds: float = 8.0) -> np.ndarray:
        sr, data = scipy.io.wavfile.read(str(wav_path))
        if data.dtype == np.uint8:
            audio = (data.astype(np.float32) - 128.0) / 128.0
        elif np.issubdtype(data.dtype, np.integer):
            info = np.iinfo(data.dtype)
            audio = data.astype(np.float32) / max(abs(info.min), info.max)
        else:
            audio = data.astype(np.float32)
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        if sr != self.sample_rate:
            audio = scipy.signal.resample_poly(audio, self.sample_rate, sr).astype(np.float32)
        max_samples = int(self.sample_rate * max_seconds)
        if len(audio) > max_samples:
            audio = audio[:max_samples]
        peak = float(np.max(np.abs(audio))) if audio.size else 0.0
        if peak > 1e-4:
            audio = audio * (0.85 / peak)
        return audio.astype(np.float32)

    def _run_flow_main(
        self,
        sequence: np.ndarray,
        text_embeddings: np.ndarray,
        states: dict[str, np.ndarray],
    ) -> tuple[np.ndarray, float, dict[str, np.ndarray]]:
        feeds = {
            "sequence": sequence,
            "text_embeddings": text_embeddings,
            **states,
        }
        outputs = self.flow_main.run(self._flow_out_names, feeds)
        conditioning = outputs[0]
        eos_logit = float(outputs[1].reshape(-1)[0])
        next_states: dict[str, np.ndarray] = {}
        for idx, item in enumerate(self.flow_state_manifest):
            next_states[item["input_name"]] = outputs[2 + idx]
        return conditioning, eos_logit, next_states

    def _get_voice_state(self, voice_wav_path: str | Path) -> dict[str, np.ndarray]:
        key = str(Path(voice_wav_path).resolve())
        cached = self._voice_state_cache.get(key)
        if cached is not None:
            return self._clone_states(cached)

        audio = self._load_audio_24k(voice_wav_path)
        voice_latents = self.mimi_encoder.run(
            None, {"audio": audio[None, None, :]}
        )[0].astype(np.float32)

        if self.insert_bos_before_voice:
            voice_cond = np.concatenate([self.bos_before_voice, voice_latents], axis=1)
        else:
            voice_cond = voice_latents

        states = self._init_states(self.flow_state_manifest, dynamic_kv=False)
        empty_seq = np.zeros((1, 0, self.latent_dim), dtype=np.float32)
        _, _, states = self._run_flow_main(empty_seq, voice_cond, states)
        self._voice_state_cache[key] = self._clone_states(states)
        return states

    def _prepare_text(self, text: str) -> str:
        t = " ".join(text.strip().split())
        if not t:
            return ""
        if t[-1] not in ".!?":
            t += "."
        return t

    def synthesize(
        self,
        text: str,
        voice_wav_path: str | Path,
        temperature: float | None = None,
        lsd_steps: int | None = None,
        eos_threshold: float | None = None,
        frames_after_eos: int = 2,
        max_frames: int = 260,
        seed: int | None = 42,
    ) -> tuple[np.ndarray, int]:
        prepared = self._prepare_text(text)
        if not prepared:
            raise ValueError("Teks kosong untuk Mengetik Pocket TTS.")

        temp = self.default_temperature if temperature is None else float(temperature)
        steps = self.lsd_steps if lsd_steps is None else max(1, int(lsd_steps))
        eos_th = self.eos_threshold if eos_threshold is None else float(eos_threshold)
        rng = np.random.default_rng(seed)

        token_ids = self.sp.encode(prepared)
        if not token_ids:
            raise ValueError("Tokenisasi teks menghasilkan daftar kosong.")

        # Estimate a safe upper bound on frames from text length
        est_max = min(max_frames, max(45, len(token_ids) * 6 + 30))

        with self._lock:
            states = self._get_voice_state(voice_wav_path)
            ids_arr = np.array([token_ids], dtype=np.int64)
            text_emb = self.text_cond.run(None, {"token_ids": ids_arr})[0].astype(np.float32)

            empty_seq = np.zeros((1, 0, self.latent_dim), dtype=np.float32)
            _, _, states = self._run_flow_main(empty_seq, text_emb, states)

            empty_text = np.zeros((1, 0, self.cond_dim), dtype=np.float32)
            curr_latent = np.full((1, 1, self.latent_dim), np.nan, dtype=np.float32)

            generated_latents: list[np.ndarray] = []
            eos_step: int | None = None
            dt = 1.0 / steps
            noise_std = np.sqrt(max(temp, 0.0))

            for step in range(est_max):
                cond, eos_logit, states = self._run_flow_main(curr_latent, empty_text, states)
                if eos_step is None and step >= 3 and eos_logit > eos_th:
                    eos_step = step
                if eos_step is not None and step >= eos_step + frames_after_eos:
                    break

                if noise_std > 0.0:
                    x = rng.normal(0.0, noise_std, size=(1, self.latent_dim)).astype(np.float32)
                else:
                    x = np.zeros((1, self.latent_dim), dtype=np.float32)

                for j in range(steps):
                    s_arr = np.array([[j * dt]], dtype=np.float32)
                    t_arr = np.array([[(j + 1) * dt]], dtype=np.float32)
                    flow_dir = self.flow_net.run(
                        None, {"c": cond, "s": s_arr, "t": t_arr, "x": x}
                    )[0]
                    x = x + flow_dir * dt

                frame_latent = x[:, None, :].astype(np.float32)
                generated_latents.append(frame_latent)
                curr_latent = frame_latent

            if not generated_latents:
                raise RuntimeError("Mengetik Pocket TTS tidak menghasilkan frame audio.")

            mimi_states = self._init_states(self.mimi_state_manifest, dynamic_kv=False)
            audio_chunks: list[np.ndarray] = []
            chunk_size = 4
            for i in range(0, len(generated_latents), chunk_size):
                latent_chunk = np.concatenate(generated_latents[i : i + chunk_size], axis=1)
                feeds = {"latent": latent_chunk, **mimi_states}
                mimi_out = self.mimi_decoder.run(self._mimi_out_names, feeds)
                audio_chunks.append(mimi_out[0].reshape(-1))
                for idx, item in enumerate(self.mimi_state_manifest):
                    mimi_states[item["input_name"]] = mimi_out[1 + idx]

        audio = np.concatenate(audio_chunks).astype(np.float32)
        return audio, self.sample_rate
