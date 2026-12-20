"""
Offline Indonesian ASR Engine (Zipformer2 INT8 ONNX via sherpa-onnx)
Model: spacewave/sherpa-onnx-streaming-zipformer2-id (MIT License, ~68 MB)
"""

from __future__ import annotations

import io
import os
import threading
import wave
from pathlib import Path

import numpy as np
import scipy.io.wavfile
import scipy.signal
import sherpa_onnx


class OfflineIndonesianASR:
    def __init__(self, model_dir: str | Path, num_threads: int | None = None):
        self.model_dir = Path(model_dir).resolve()
        encoder = self._find_file("encoder*.int8.onnx", "encoder*.onnx")
        decoder = self._find_file("decoder*.int8.onnx", "decoder*.onnx")
        joiner = self._find_file("joiner*.int8.onnx", "joiner*.onnx")
        tokens = self.model_dir / "tokens.txt"

        if not (encoder and decoder and joiner and tokens.is_file()):
            raise FileNotFoundError(
                f"Berkas model ASR ONNX tidak lengkap di {self.model_dir}. "
                "Jalankan scripts/download_asr_id_onnx.py."
            )

        threads = num_threads or min(os.cpu_count() or 4, 4)
        self.sample_rate = 16000
        self.recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(
            tokens=str(tokens),
            encoder=str(encoder),
            decoder=str(decoder),
            joiner=str(joiner),
            num_threads=threads,
            sample_rate=self.sample_rate,
            feature_dim=80,
            decoding_method="greedy_search",
            provider="cpu",
        )
        self._lock = threading.Lock()

    def _find_file(self, *patterns: str) -> Path | None:
        for pat in patterns:
            matches = sorted(self.model_dir.glob(pat))
            if matches:
                return matches[0]
        return None

    def _decode_wav_bytes(self, audio_bytes: bytes) -> tuple[np.ndarray, int]:
        try:
            sr, data = scipy.io.wavfile.read(io.BytesIO(audio_bytes))
        except Exception:
            with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
                sr = wf.getframerate()
                channels = wf.getnchannels()
                sampwidth = wf.getsampwidth()
                raw = wf.readframes(wf.getnframes())
            if sampwidth == 2:
                data = np.frombuffer(raw, dtype=np.int16)
            elif sampwidth == 4:
                data = np.frombuffer(raw, dtype=np.int32)
            else:
                raise ValueError(f"Lebar sample WAV tidak didukung: {sampwidth} byte")
            if channels > 1:
                data = data.reshape(-1, channels)

        if data.dtype == np.uint8:
            audio = (data.astype(np.float32) - 128.0) / 128.0
        elif np.issubdtype(data.dtype, np.integer):
            info = np.iinfo(data.dtype)
            audio = data.astype(np.float32) / max(abs(info.min), info.max)
        else:
            audio = data.astype(np.float32)

        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        return audio, int(sr)

    def transcribe_array(self, audio: np.ndarray, sample_rate: int = 16000) -> str:
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        if audio.size == 0:
            return ""
        if sample_rate != self.sample_rate:
            audio = scipy.signal.resample_poly(audio, self.sample_rate, sample_rate).astype(np.float32)

        # Tambah tail silence 0.4 detik agar token terakhir di-flush oleh Zipformer streaming
        tail_pad = np.zeros(int(self.sample_rate * 0.4), dtype=np.float32)
        padded = np.concatenate([audio, tail_pad])

        with self._lock:
            stream = self.recognizer.create_stream()
            stream.accept_waveform(self.sample_rate, padded)
            stream.input_finished()
            while self.recognizer.is_ready(stream):
                self.recognizer.decode_stream(stream)
            result = self.recognizer.get_result(stream)

        text = result.text if hasattr(result, "text") else str(result)
        cleaned = " ".join(text.strip().split())
        if cleaned and cleaned.isupper():
            cleaned = cleaned.lower()
            cleaned = cleaned[0].upper() + cleaned[1:]
        return cleaned

    def transcribe_wav_bytes(self, audio_bytes: bytes) -> str:
        if not audio_bytes or len(audio_bytes) <= 44:
            return ""
        audio, sr = self._decode_wav_bytes(audio_bytes)
        return self.transcribe_array(audio, sample_rate=sr)
