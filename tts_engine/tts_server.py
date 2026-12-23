#!/usr/bin/env python3
"""
EduVis AI - Local TTS Server (drat / VITS Indonesian Model)
Port: 18766
"""

import os
import sys

# Keep native FAISS/OpenMP/PyTorch workloads single-threaded to avoid OpenMP
# runtime crashes and uncontrolled worker-thread amplification on macOS.
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["VECLIB_MAXIMUM_THREADS"] = "1"
os.environ["NUMEXPR_NUM_THREADS"] = "1"
os.environ["KMP_BLOCKTIME"] = "0"
os.environ["KMP_DUPLICATE_LIB_OK"] = "TRUE"

import re
import json
import uuid
import io
import asyncio
import importlib.util
import wave
import tempfile
import subprocess
import threading
from pathlib import Path
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

# Base paths
CODE_DIR = Path(__file__).resolve().parent
ROOT_DIR = Path(os.environ.get("EDUVIS_TTS_DATA_DIR", str(CODE_DIR))).expanduser()
VENV_BIN_DIR = ROOT_DIR / ".venv_tts" / ("Scripts" if os.name == "nt" else "bin")
VENV_PYTHON = VENV_BIN_DIR / ("python.exe" if os.name == "nt" else "python3")
BIN_TTS = VENV_BIN_DIR / ("tts.exe" if os.name == "nt" else "tts")
DATA_DIR = ROOT_DIR / "TTS-Indonesia-Gratis" / "g2p_id" / "data"
CONFIG_FILE = ROOT_DIR / "TTS-Indonesia-Gratis" / "config.json"
MODEL_FILE = ROOT_DIR / "models" / "tts_indonesia" / "checkpoint_1260000-inference.pth"
PIPER_MODEL_FILE = ROOT_DIR / "models" / "piper" / "id_ID-news_tts-medium-q8.onnx"
PIPER_CONFIG_FILE = Path(f"{PIPER_MODEL_FILE}.json")
MENGETIK_MODEL_DIR = ROOT_DIR / "models" / "mengetik_voice_id_onnx"
ASR_MODEL_DIR = ROOT_DIR / "models" / "asr_id_onnx"
MENGETIK_VOICE_MAP = {
    "mengetik-id": MENGETIK_MODEL_DIR / "voices" / "female_id.wav",
    "mengetik-pria": MENGETIK_MODEL_DIR / "voices" / "male_id.wav",
}

# Ensure config.json points to the correct speakers.pth
if not CONFIG_FILE.exists() and DATA_DIR.exists():
    config_base_file = DATA_DIR / "config.json"
    speakers_file = DATA_DIR / "speakers.pth"
    if config_base_file.exists():
        with open(config_base_file, "r", encoding="utf-8") as f:
            d = json.load(f)
        d["model_args"]["speakers_file"] = str(speakers_file.resolve())
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(d, f, indent=2)

# Import g2p_id and terbilang directly
sys.path.insert(0, str((ROOT_DIR / "TTS-Indonesia-Gratis").resolve()))
G2P_INIT_ERROR = None
try:
    import g2p_id
    from g2p_id.scripts.terbilang import terbilang
    g2p = g2p_id.G2P()
except Exception as e:
    print(f"Warning initializing g2p_id: {e}")
    g2p = None
    G2P_INIT_ERROR = e
    terbilang = lambda n: str(n)

# Global in-memory synthesizer
SYNTHESIZER = None
SYNTHESIZER_LOADING = False
SYNTHESIZER_READY_EVENT = threading.Event()
SYNTHESIZER_LOAD_LOCK = threading.Lock()
SYNTHESIS_LOCK = threading.Lock()
G2P_LOCK = threading.Lock()
AUDIO_CACHE_LOCK = threading.Lock()
RVC_LOAD_LOCK = threading.Lock()
PIPER_VOICE = None
PIPER_LOAD_LOCK = threading.Lock()
PIPER_SYNTHESIS_LOCK = threading.Lock()
MENGETIK_ENGINE = None
MENGETIK_LOAD_LOCK = threading.Lock()
ASR_ENGINE = None
ASR_LOAD_LOCK = threading.Lock()


def cache_get(key):
    with AUDIO_CACHE_LOCK:
        return AUDIO_CACHE.get(key)


def cache_set(key, value):
    with AUDIO_CACHE_LOCK:
        if len(AUDIO_CACHE) > 256:
            for old_key in list(AUDIO_CACHE.keys())[:32]:
                AUDIO_CACHE.pop(old_key, None)
        AUDIO_CACHE[key] = value


class PiperUnavailableError(RuntimeError):
    pass


class MengetikUnavailableError(RuntimeError):
    pass


class AsrUnavailableError(RuntimeError):
    pass


class EdgeTTSUnavailableError(RuntimeError):
    pass


class EdgeTTSVoiceError(ValueError):
    pass


def get_asr_engine():
    global ASR_ENGINE
    if ASR_ENGINE is not None:
        return ASR_ENGINE

    if not (ASR_MODEL_DIR / "tokens.txt").is_file():
        raise AsrUnavailableError(
            "Model ASR Indonesia ONNX belum terpasang. Jalankan scripts/download_asr_id_onnx.py."
        )

    try:
        from asr_onnx import OfflineIndonesianASR
    except ImportError as error:
        raise AsrUnavailableError(
            f"Runtime ASR lokal belum terpasang ({error}). Jalankan .venv_tts/bin/python -m pip install sherpa-onnx."
        ) from error

    with ASR_LOAD_LOCK:
        if ASR_ENGINE is None:
            print("⏳ Memuat Offline Indonesian ASR ONNX (Zipformer2 INT8) ke RAM...")
            ASR_ENGINE = OfflineIndonesianASR(ASR_MODEL_DIR)
            print("✅ Offline Indonesian ASR ONNX siap digunakan!")
    return ASR_ENGINE


def get_mengetik_engine():
    global MENGETIK_ENGINE
    if MENGETIK_ENGINE is not None:
        return MENGETIK_ENGINE

    bundle_file = MENGETIK_MODEL_DIR / "bundle.json"
    if not bundle_file.is_file():
        raise MengetikUnavailableError(
            "Model Mengetik Pocket TTS belum terpasang. Jalankan scripts/download_mengetik_voice.py."
        )

    try:
        from mengetik_tts import MengetikPocketTTS
    except ImportError as error:
        raise MengetikUnavailableError(
            f"Runtime Mengetik Pocket TTS belum lengkap ({error}). Pasang onnxruntime & sentencepiece."
        ) from error

    with MENGETIK_LOAD_LOCK:
        if MENGETIK_ENGINE is None:
            print("⏳ Memuat Mengetik Pocket TTS ONNX (INT8) ke RAM...")
            MENGETIK_ENGINE = MengetikPocketTTS(MENGETIK_MODEL_DIR)
            print("✅ Mengetik Pocket TTS ONNX siap digunakan!")
    return MENGETIK_ENGINE


def get_piper_voice():
    global PIPER_VOICE
    if PIPER_VOICE is not None:
        return PIPER_VOICE

    if not PIPER_MODEL_FILE.is_file() or not PIPER_CONFIG_FILE.is_file():
        raise PiperUnavailableError(
            "Model Piper belum terpasang. Jalankan scripts/download_piper_news_voice.py."
        )

    try:
        from piper import PiperVoice
    except ImportError as error:
        raise PiperUnavailableError(
            "Runtime Piper belum terpasang. Jalankan "
            ".venv_tts/bin/python3 -m pip install -r requirements-piper.txt."
        ) from error

    with PIPER_LOAD_LOCK:
        if PIPER_VOICE is None:
            PIPER_VOICE = PiperVoice.load(
                str(PIPER_MODEL_FILE),
                config_path=str(PIPER_CONFIG_FILE),
                use_cuda=False,
            )
    return PIPER_VOICE

def get_synthesizer():
    global SYNTHESIZER
    if SYNTHESIZER is not None:
        return SYNTHESIZER
    if not (MODEL_FILE.exists() and MODEL_FILE.stat().st_size > 300_000_000):
        return None
    with SYNTHESIZER_LOAD_LOCK:
        if SYNTHESIZER is not None:
            return SYNTHESIZER
        try:
            try:
                import torch
                torch.set_num_threads(min(4, os.cpu_count() or 4))
            except Exception:
                pass
            from TTS.utils.synthesizer import Synthesizer
            print("⏳ Memuat model VITS ke RAM untuk inferensi ultra-cepat...")
            synth = Synthesizer(
                tts_checkpoint=str(MODEL_FILE.resolve()),
                tts_config_path=str(CONFIG_FILE.resolve()),
                use_cuda=False
            )
            # Injeksi Karakter Kustom Kloning Tokoh & Anak-anak Lucu
            try:
                import torch
                sm = synth.tts_model.speaker_manager
                emb_table = synth.tts_model.emb_g.weight.data
                idx_jv04285 = sm.name_to_id.get("JV-04285", 14)
                idx_su08659 = sm.name_to_id.get("SU-08659", 75)
                idx_wibowo = sm.name_to_id.get("wibowo", 82)
                idx_jv3424 = sm.name_to_id.get("JV-03424", 11)
                idx_jv264 = sm.name_to_id.get("JV-00264", 1)
                idx_jv8736 = sm.name_to_id.get("JV-08736", 36)
                idx_jv7638 = sm.name_to_id.get("JV-07638", 30)
                idx_su3887 = sm.name_to_id.get("SU-03887", 60)
                idx_jv4679 = sm.name_to_id.get("JV-04679", 16)
                idx_jv1519 = sm.name_to_id.get("JV-01519", 4)
                idx_gadis  = sm.name_to_id.get("gadis", 81)
                idx_ardi   = sm.name_to_id.get("ardi", 80)

                # 1. Tokoh Orator / Prabowo: F0 ~110-116 Hz, Spectral Centroid ~1600-2000 Hz
                orator_emb = (0.38 * emb_table[idx_jv04285] + 0.37 * emb_table[idx_su08659] + 0.25 * emb_table[idx_wibowo]).unsqueeze(0)
                
                # 2. Tokoh Bersahaja / Jokowi (Terkalibrasi dari RVC & jokowi-orasi.mp3: F0 Mean ~194-196 Hz)
                # Blend: 40% JV-00264 (medok vokal tinggi) + 35% JV-01519 (tenor santun) + 25% wibowo (artikulasi wibawa)
                jkw_emb = (0.40 * emb_table[idx_jv264] + 0.35 * emb_table[idx_jv1519] + 0.25 * emb_table[idx_wibowo]).unsqueeze(0)

                # 3. Lala (Anak Perempuan Lucu & Menggemaskan): F0 ~318 Hz
                lala_emb = (0.55 * emb_table[idx_jv8736] + 0.45 * emb_table[idx_jv7638]).unsqueeze(0)

                # 4. Kiki (Anak Laki-Laki Cilik Ceria & Enerjik): F0 ~301 Hz
                kiki_emb = (0.50 * emb_table[idx_su3887] + 0.30 * emb_table[idx_jv4679] + 0.20 * emb_table[idx_ardi]).unsqueeze(0)

                idx_sari   = sm.name_to_id.get("JV-01392", 3)
                idx_tari   = sm.name_to_id.get("JV-02884", 8)

                # 5. Mimi (Balita Manis & Gemas): F0 ~300 Hz
                mimi_emb = (0.50 * emb_table[idx_jv8736] + 0.30 * emb_table[idx_gadis] + 0.20 * emb_table[idx_jv1519]).unsqueeze(0)

                # 6. Dewi (Narator Audiobook & Cerita Puitis StorySight): F0 ~219 Hz
                dewi_emb = (0.50 * emb_table[idx_gadis] + 0.35 * emb_table[idx_sari] + 0.15 * emb_table[idx_tari]).unsqueeze(0)

                new_weight = torch.cat([emb_table, orator_emb, jkw_emb, lala_emb, kiki_emb, mimi_emb, dewi_emb], dim=0)
                new_emb = torch.nn.Embedding(new_weight.shape[0], 256)
                new_emb.weight.data = new_weight
                synth.tts_model.emb_g = new_emb

                n = new_weight.shape[0]
                sm.name_to_id["orator"] = n - 6
                sm.name_to_id["prabowo"] = n - 6
                sm.name_to_id["jokowi"] = n - 5
                sm.name_to_id["lala"] = n - 4
                sm.name_to_id["kiki"] = n - 3
                sm.name_to_id["mimi"] = n - 2
                sm.name_to_id["dewi"] = n - 1
                for spk in ("orator", "prabowo", "jokowi", "lala", "kiki", "mimi", "dewi"):
                    if spk not in sm.speaker_names:
                        sm.speaker_names.append(spk)
                print("✅ Karakter 'Orator', 'Prabowo', 'Jokowi', 3 Anak Lucu, & 'Dewi (Audiobook)' aktif!")
            except Exception as e:
                print(f"Peringatan registrasi karakter kloning tokoh: {e}")
            SYNTHESIZER = synth
            print("✅ Model VITS tersimpan di RAM, siap inferensi instan jernih!")
        except Exception as e:
            print(f"Peringatan memuat synthesizer in-memory: {e}")
            SYNTHESIZER = None
    return SYNTHESIZER

# Global RVC Voice Converters Map (per-character caching)
RVC_CONVERTERS = {}

def get_rvc_converter(character="jokowi"):
    global RVC_CONVERTERS
    character = str(character or "jokowi").lower().strip()
    if character in RVC_CONVERTERS:
        return RVC_CONVERTERS[character]
    with RVC_LOAD_LOCK:
        if character in RVC_CONVERTERS:
            return RVC_CONVERTERS[character]
        model_p = ROOT_DIR / "models" / "rvc" / character / "model.pth"
        index_p = ROOT_DIR / "models" / "rvc" / character / "model.index"
        rmvpe_p = ROOT_DIR / "rmvpe.pt"
        if not model_p.exists():
            print(f"⚠️ [RVC] Model {character} tidak ditemukan: {model_p}")
            return None
        if not rmvpe_p.exists():
            print(f"⚠️ [RVC] Model RMVPE tidak ditemukan: {rmvpe_p}")
            return None
        try:
            from rvc_converter import RVCVoiceConverter
            print(f"⏳ Mengaktifkan RVC Neural Voice Converter ({character})...")
            conv = RVCVoiceConverter(
                model_path=str(model_p.resolve()),
                index_path=str(index_p.resolve()) if index_p.exists() else None,
                rmvpe_path=str(rmvpe_p.resolve()),
                character_name=character,
            )
            RVC_CONVERTERS[character] = conv
            print(f"✅ RVC Neural Voice Converter ({character}) aktif di RAM!")
            return conv
        except Exception as e:
            import traceback
            print(f"Peringatan memuat RVC Voice Converter ({character}): {e}")
            traceback.print_exc()
    return RVC_CONVERTERS.get(character)

def process_tts_audio(wav, sample_rate, max_gain=None):
    import numpy as np

    audio = np.array(wav, dtype=np.float32)
    if audio.size == 0 or not np.isfinite(audio).all():
        raise ValueError("Audio TTS kosong atau berisi nilai non-finite.")

    # 1. Hapus DC offset
    audio = audio - np.mean(audio)

    # 1b. Pangkas hening mati (leading/trailing silence) bawaan VITS agar jeda antar kalimat rapat & natural
    mono_env = np.abs(audio) if audio.ndim == 1 else np.max(np.abs(audio), axis=1)
    peak_raw = float(np.max(mono_env)) if mono_env.size else 0.0
    if peak_raw > 1e-4:
        silence_thresh = max(0.008, peak_raw * 0.02)
        non_silent = np.flatnonzero(mono_env > silence_thresh)
        if non_silent.size > 0:
            pad_lead = int(sample_rate * 0.012)   # Sisakan 12ms saja di awal kalimat
            pad_trail = int(sample_rate * 0.035)  # Sisakan 35ms saja di akhir kalimat
            start_idx = max(0, int(non_silent[0]) - pad_lead)
            end_idx = min(len(audio), int(non_silent[-1]) + 1 + pad_trail)
            if end_idx - start_idx > int(sample_rate * 0.04):
                audio = audio[start_idx:end_idx]

    # 2. Soft-clipper tanh lembut untuk meredam lonjakan transien tanpa distorsi persegi
    threshold = 0.88
    over_mask = np.abs(audio) > threshold
    if np.any(over_mask):
        audio[over_mask] = np.sign(audio[over_mask]) * (
            threshold + (1.0 - threshold) * np.tanh((np.abs(audio[over_mask]) - threshold) / max(1e-4, (1.0 - threshold)))
        )

    # Target -2.1 dBFS leaves headroom for Web Audio resampling; max_gain caps boosts on quiet inputs.
    peak = np.max(np.abs(audio))
    if peak > 1e-4:
        gain = 0.78 / peak
        if max_gain is not None:
            gain = min(gain, max_gain)
        audio = audio * gain

    # 4. Micro fade-in 8ms & fade-out kosinus lembut 28ms + 60ms zero-padding di akhir
    # untuk menghilangkan noise/desis vocoder & klik buffer di akhir pemutaran TTS
    fade_in_len = int(sample_rate * 0.008)
    fade_out_len = int(sample_rate * 0.028)
    if len(audio) > fade_in_len + fade_out_len:
        fade_in = 0.5 * (1.0 - np.cos(np.linspace(0, np.pi, fade_in_len)))
        fade_out = 0.5 * (1.0 + np.cos(np.linspace(0, np.pi, fade_out_len)))
        in_shape = (fade_in_len,) + (1,) * (audio.ndim - 1)
        out_shape = (fade_out_len,) + (1,) * (audio.ndim - 1)
        audio[:fade_in_len] *= fade_in.reshape(in_shape)
        audio[-fade_out_len:] *= fade_out.reshape(out_shape)

    tail_silence = int(sample_rate * 0.060)
    if tail_silence > 0:
        pad_shape = (tail_silence,) + audio.shape[1:]
        audio = np.concatenate([audio, np.zeros(pad_shape, dtype=np.float32)], axis=0)

    return audio


def master_audio_to_bytes(wav, sample_rate=22050):
    import numpy as np
    import scipy.io.wavfile

    audio = process_tts_audio(wav, sample_rate)
    pcm16 = np.clip(audio * 32767.0, -32767.0, 32767.0).astype(np.int16)
    buf = io.BytesIO()
    scipy.io.wavfile.write(buf, sample_rate, pcm16)
    return buf.getvalue()


def master_audio_with_clipper(wav, out_path, sample_rate=22050):
    import numpy as np
    import scipy.io.wavfile

    audio = process_tts_audio(wav, sample_rate)
    pcm16 = np.clip(audio * 32767.0, -32767.0, 32767.0).astype(np.int16)
    scipy.io.wavfile.write(out_path, sample_rate, pcm16)


def normalize_piper_wav(audio_bytes):
    import numpy as np
    import scipy.io.wavfile

    sample_rate, samples = scipy.io.wavfile.read(io.BytesIO(audio_bytes))
    if np.issubdtype(samples.dtype, np.floating):
        audio = samples.astype(np.float32)
    elif samples.dtype == np.uint8:
        audio = (samples.astype(np.float32) - 128.0) / 128.0
    elif np.issubdtype(samples.dtype, np.integer):
        limits = np.iinfo(samples.dtype)
        audio = samples.astype(np.float32) / max(abs(limits.min), limits.max)
    else:
        raise ValueError(f"Format sample WAV Piper tidak didukung: {samples.dtype}")

    audio = process_tts_audio(audio, sample_rate, max_gain=1.25)
    pcm16 = np.clip(audio * 32767.0, -32767.0, 32767.0).astype(np.int16)
    normalized_wav = io.BytesIO()
    scipy.io.wavfile.write(normalized_wav, sample_rate, pcm16)
    return normalized_wav.getvalue()

DIGIT_WORDS = {
    "0": "nol",
    "1": "satu",
    "2": "dua",
    "3": "tiga",
    "4": "empat",
    "5": "lima",
    "6": "enam",
    "7": "tujuh",
    "8": "delapan",
    "9": "sembilan",
}


def _digits_to_words(digit_str):
    return " ".join(DIGIT_WORDS.get(ch, ch) for ch in str(digit_str) if ch in DIGIT_WORDS)


def _safe_terbilang(n_str):
    raw = str(n_str or "").strip()
    if not raw or not raw.isdigit():
        return raw
    if len(raw) > 12 or (len(raw) > 1 and raw.startswith("0")):
        return _digits_to_words(raw)
    try:
        return terbilang(int(raw))
    except Exception:
        return _digits_to_words(raw)


def ganti_angka(s):
    s = re.sub(
        r"\bRp\.?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\b",
        lambda m: (
            _safe_terbilang(m.group(1).replace(".", ""))
            + " rupiah"
            + (f" koma {_digits_to_words(m.group(2))}" if m.group(2) else "")
        ),
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"\b\d{1,3}(?:\.\d{3})+\b",
        lambda m: _safe_terbilang(m.group(0).replace(".", "")),
        s,
    )
    s = re.sub(
        r"(?<!\d)(\d+)[,.](\d+)(?!\d)",
        lambda m: f"{_safe_terbilang(m.group(1))} koma {_digits_to_words(m.group(2))}",
        s,
    )
    return re.sub(r"\d+", lambda m: _safe_terbilang(m.group(0)), s)


def ganti_persen(s):
    while True:
        i = s.find('%')
        if i < 0:
            return s
        s = s[:i] + ' persen' + s[i+1:]

def ganti_titik_dua(s):
    while True:
        match = re.search(r'\b\w+:', s)
        if not match:
            return s
        awal, akhir = match.span()
        s = s[:akhir-1] + ',' + s[akhir:]

def strip_stage_directions(text):
    text = str(text or '')
    text = re.sub(r'```[\s\S]*?```', ' ', text)
    text = re.sub(r'`([^`]+)`', r'\1', text)
    text = re.sub(r'\$\$[\s\S]*?\$\$', ' ', text)
    text = re.sub(r'\$[^$\n]+\$', ' ', text)
    text = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', text)
    # Hapus baris yang seluruhnya berupa petunjuk musik / panggung dalam tanda kurung () atau []
    text = re.sub(r'^\s*[\(\[][^\)\]]+[\)\]]\s*$', '', text, flags=re.MULTILINE)
    # Hapus petunjuk musik, sfx, jeda, audio di mana saja dalam tanda kurung
    text = re.sub(r'[\(\[][^\)\]]*(?:musik|music|audio|sfx|sound|efek|backsound|bgm|jeda|pause|volume|beat|upbeat|slow|fade|hening|tertawa|senyum|desah|berbisik|nada|vokal|intro|outro)[^\)\]]*[\)\]]', '', text, flags=re.IGNORECASE)
    # Hapus prefix nama pembicara & AI persona eksplisit (hanya dengan titik dua)
    text = re.sub(
        r'^\s*(?:\[|\*\*|\*)?\s*(?:arsi|eduvis|gemma(?:[-_ ]?\d+[a-z]*)?|ai|asisten|assistant|model|bot|konsultan|tutor|guru|pembicara|narator|narrator|suara|vo|voiceover|voice\s*over|jawaban|respon|response|rani|budi|host\s*[ab12]|gadis|ardi|wibowo|citra|bimo|sari|dimas|bayu|tari|juminten|asep|orator|jokowi|prabowo|lala|kiki|mimi|dewi|piper)\s*(?:\]|\*\*|\*)?\s*:\s*',
        '',
        text,
        flags=re.IGNORECASE | re.MULTILINE,
    )
    # Hapus simbol formatting markdown
    text = re.sub(r'[*_#`>]', '', text)
    return text.strip()

def text_normalization(content):
    content = strip_stage_directions(content)
    content = content.replace("°C", " derajat celsius").replace("°F", " derajat fahrenheit")
    content = re.sub(r"\s+&\s+", " dan ", content)
    text_list = []
    for line in content.splitlines():
        line = line.strip()
        if not line:
            continue
        if line[-1] not in ['.', '?', '!']:
            line = line + '.'
        line = ganti_angka(line)
        line = ganti_persen(line)
        line = ganti_titik_dua(line)
        text_list.append(line)
    return '\n'.join(text_list)


def split_text_for_tts(text, max_chars=220):
    raw_lines = [ln.strip() for ln in str(text or "").splitlines() if ln.strip()]
    units = []
    for line in raw_lines:
        parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+", line) if p.strip()]
        for part in parts:
            if len(part) <= max_chars:
                units.append(part)
                continue
            subparts = [sp.strip() for sp in re.split(r"(?<=[,;])\s+", part) if sp.strip()]
            buf = ""
            for sp in subparts:
                if len(sp) > max_chars:
                    if buf:
                        units.append(buf)
                        buf = ""
                    words = sp.split()
                    cur = ""
                    for w in words:
                        cand = f"{cur} {w}".strip() if cur else w
                        if len(cand) <= max_chars:
                            cur = cand
                        else:
                            if cur:
                                units.append(cur)
                            cur = w[:max_chars] if len(w) > max_chars and not cur else w
                    if cur:
                        units.append(cur)
                else:
                    cand = f"{buf} {sp}".strip() if buf else sp
                    if len(cand) <= max_chars:
                        buf = cand
                    else:
                        if buf:
                            units.append(buf)
                        buf = sp
            if buf:
                units.append(buf)

    chunks = []
    acc = ""
    for unit in units:
        if not unit:
            continue
        cand = f"{acc} {unit}".strip() if acc else unit
        if len(cand) <= max_chars:
            acc = cand
        else:
            if acc:
                chunks.append(acc)
            acc = unit
    if acc:
        chunks.append(acc)

    final_chunks = []
    for ch in chunks:
        ch = ch.strip()
        if not ch:
            continue
        if ch[-1] not in ".!?":
            ch += "."
        final_chunks.append(ch)
    return final_chunks


def stitch_audio_segments(segments, sample_rate=22050, pause_ms=180):
    import numpy as np

    valid = []
    for seg in segments:
        arr = np.asarray(seg, dtype=np.float32).reshape(-1)
        if arr.size > 0:
            valid.append(process_tts_audio(arr, sample_rate))
    if not valid:
        raise ValueError("Tidak ada segmen audio TTS yang valid.")
    if len(valid) == 1:
        return valid[0]
    pause_samples = max(0, int(round(sample_rate * (pause_ms / 1000.0))))
    gap = np.zeros(pause_samples, dtype=np.float32)
    joined = []
    for idx, arr in enumerate(valid):
        if idx > 0 and pause_samples > 0:
            joined.append(gap)
        joined.append(arr)
    return np.concatenate(joined).astype(np.float32)


def time_stretch_mono(audio, speed, sample_rate=24000):
    import numpy as np

    arr = np.asarray(audio, dtype=np.float32).reshape(-1)
    spd = max(0.6, min(1.6, float(speed)))
    if abs(spd - 1.0) <= 0.03 or arr.size == 0:
        return arr
    win_len = max(256, int(round(sample_rate * 0.032)))
    if arr.size < win_len * 2:
        return arr
    hop_out = max(64, win_len // 4)
    hop_in = max(1, int(round(hop_out * spd)))
    search_rad = max(16, win_len // 8)
    window = np.hanning(win_len).astype(np.float32)
    est_out = int(round(arr.size / spd)) + win_len * 2
    out = np.zeros(est_out, dtype=np.float32)
    norm = np.zeros(est_out, dtype=np.float32)

    in_pos = 0
    out_pos = 0
    max_in_start = arr.size - win_len
    while in_pos <= max_in_start and out_pos + win_len <= est_out:
        aligned_in = in_pos
        if out_pos > 0:
            overlap_len = min(hop_out, win_len // 2)
            prev_tail = out[out_pos : out_pos + overlap_len]
            if np.any(prev_tail):
                best_offset = 0
                best_score = -1e18
                lo = max(0, in_pos - search_rad)
                hi = min(max_in_start, in_pos + search_rad)
                step = max(1, search_rad // 8)
                for cand in range(lo, hi + 1, step):
                    seg = arr[cand : cand + overlap_len]
                    score = float(np.dot(prev_tail, seg))
                    if score > best_score:
                        best_score = score
                        best_offset = cand
                aligned_in = best_offset
        frame = arr[aligned_in : aligned_in + win_len] * window
        out[out_pos : out_pos + win_len] += frame
        norm[out_pos : out_pos + win_len] += window
        in_pos += hop_in
        out_pos += hop_out

    valid_len = min(est_out, out_pos + win_len)
    out = out[:valid_len]
    norm = norm[:valid_len]
    nonzero = norm > 1e-4
    out[nonzero] /= norm[nonzero]
    return np.nan_to_num(out, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)

SPEAKER_CONFIGS = {
    "gadis": {
        "speaker_idx": "gadis",
        "name": "Gadis — Perempuan Merdu & Elegan (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Suara perempuan merdu, artikulatif, dan anggun.",
        "length_scale": 1.0,
        "noise_scale": 0.42,
        "noise_scale_dp": 0.42,
    },
    "ardi": {
        "speaker_idx": "ardi",
        "name": "Ardi — Pria Lembut & Bersahabat (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Suara laki-laki hangat, santai, dan bersahabat.",
        "length_scale": 1.0,
        "noise_scale": 0.40,
        "noise_scale_dp": 0.40,
    },
    "wibowo": {
        "speaker_idx": "wibowo",
        "name": "Wibowo — Pria Dewasa & Berwibawa (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Suara berat, karismatik, cocok untuk pidato dan narasi formal.",
        "length_scale": 0.96,
        "noise_scale": 0.36,
        "noise_scale_dp": 0.38,
    },
    "citra": {
        "speaker_idx": "JV-00658",
        "name": "Citra — Perempuan Ceria & Ekspresif (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Suara wanita muda yang lincah, ekspresif, dan ceria.",
        "length_scale": 1.0,
        "noise_scale": 0.40,
        "noise_scale_dp": 0.40,
    },
    "bimo": {
        "speaker_idx": "SU-00600",
        "name": "Bimo — Narator Dokumenter & Tegas (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Vokal narator dokumenter dengan artikulasi tegas dan dalam.",
        "length_scale": 0.98,
        "noise_scale": 0.38,
        "noise_scale_dp": 0.40,
    },
    "sari": {
        "speaker_idx": "JV-01392",
        "name": "Sari — Pengajar Lembut & Artikulatif (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Vokal guru instruktur yang sabar, lembut, dan jelas.",
        "length_scale": 1.04,
        "noise_scale": 0.38,
        "noise_scale_dp": 0.40,
    },
    "dimas": {
        "speaker_idx": "SU-01038",
        "name": "Dimas — Pemuda Santai & Kasual (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Gaya bicara santai sehari-hari, santai dan modern.",
        "length_scale": 1.0,
        "noise_scale": 0.45,
        "noise_scale_dp": 0.45,
    },
    "bayu": {
        "speaker_idx": "SU-02092",
        "name": "Bayu — Pemuda Cerdas & Enerjik (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Intonasi cerdas, optimis, dan bersemangat.",
        "length_scale": 0.94,
        "noise_scale": 0.48,
        "noise_scale_dp": 0.48,
    },
    "tari": {
        "speaker_idx": "JV-02884",
        "name": "Tari — Gadis Remaja & Ramah (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Suara cerah, berseri-seri, dan penuh kehangatan.",
        "length_scale": 0.95,
        "noise_scale": 0.50,
        "noise_scale_dp": 0.48,
    },
    "JV-00264": {
        "speaker_idx": "JV-00264",
        "name": "Juminten — Logat Jawa Medok Autentik (JV)",
        "lang": "jv-ID",
        "gender": "female",
        "desc": "Dialek Jawa medok yang khas, ramah, dan bersahaja.",
        "length_scale": 1.0,
        "noise_scale": 0.45,
        "noise_scale_dp": 0.45,
    },
    "SU-00060": {
        "speaker_idx": "SU-00060",
        "name": "Asep — Logat Sunda Akang Ramah (SU)",
        "lang": "su-ID",
        "gender": "male",
        "desc": "Dialek Sunda akrab, luwes, dan bersahabat.",
        "length_scale": 1.0,
        "noise_scale": 0.45,
        "noise_scale_dp": 0.45,
    },
    "orator": {
        "speaker_idx": "orator",
        "name": "Orator — Karismatik, Tegas & Menggelegar (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Tiruan vokal orasi tegas, karismatik, berapi-api, dan berwibawa tinggi.",
        "length_scale": 0.90,
        "noise_scale": 0.54,
        "noise_scale_dp": 0.50,
    },
    "jokowi": {
        "speaker_idx": "jokowi",
        "name": "Jokowi — RVC Neural 40kHz Asli (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Kloning vokal 100% autentik berbasis model RVC neural 175 epoch & retrieval FAISS 40kHz.",
        "length_scale": 1.24,
        "noise_scale": 0.38,
        "noise_scale_dp": 0.38,
    },
    "prabowo": {
        "speaker_idx": "prabowo",
        "name": "Prabowo — RVC Neural 32kHz Asli (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Kloning vokal 100% autentik berbasis model RVC v2 neural 340 epoch & retrieval FAISS 32kHz.",
        "length_scale": 1.05,
        "noise_scale": 0.38,
        "noise_scale_dp": 0.40,
    },
    "lala": {
        "speaker_idx": "lala",
        "name": "Lala — Anak Perempuan Lucu & Imut (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Suara anak perempuan ceria, imut, menggemaskan, nada tinggi manis.",
        "length_scale": 0.90,
        "noise_scale": 0.58,
        "noise_scale_dp": 0.55,
    },
    "kiki": {
        "speaker_idx": "kiki",
        "name": "Kiki — Bocah Laki-laki Ceria & Enerjik (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Suara bocah laki-laki polos, ceria, enerjik, penuh rasa ingin tahu.",
        "length_scale": 0.88,
        "noise_scale": 0.60,
        "noise_scale_dp": 0.52,
    },
    "mimi": {
        "speaker_idx": "mimi",
        "name": "Mimi — Balita Gemas & Manis (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Suara si kecil balita lucu yang menggemaskan, lembut, dan manja.",
        "length_scale": 0.95,
        "noise_scale": 0.64,
        "noise_scale_dp": 0.58,
    },
    "dewi": {
        "speaker_idx": "dewi",
        "name": "Dewi — Narator Audiobook & Puitis (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Vokal narator audiobook lembut, hangat, puitis, dan penuh penghayatan rasa.",
        "length_scale": 1.08,
        "noise_scale": 0.36,
        "noise_scale_dp": 0.40,
    },
    "piper-news": {
        "speaker_idx": "piper-news",
        "name": "News TTS — Narator Berita Piper (ID)",
        "lang": "id-ID",
        "gender": "unknown",
        "desc": "Suara tunggal Bahasa Indonesia dari model Piper medium Q8.",
        "length_scale": 1.0,
        "noise_scale": 0.667,
        "noise_scale_dp": 0.8,
    },
    "mengetik-id": {
        "speaker_idx": "mengetik-id",
        "name": "Mengetik — Pocket TTS ONNX Wanita (ID)",
        "lang": "id-ID",
        "gender": "female",
        "desc": "Model Mengetik Voice ID (Kyutai Pocket TTS ONNX INT8, 24kHz) berbasis dataset LEMAS dengan vokal wanita alami.",
        "length_scale": 1.0,
        "noise_scale": 0.3,
        "noise_scale_dp": 0.3,
    },
    "mengetik-pria": {
        "speaker_idx": "mengetik-pria",
        "name": "Mengetik — Pocket TTS ONNX Pria (ID)",
        "lang": "id-ID",
        "gender": "male",
        "desc": "Model Mengetik Voice ID (Kyutai Pocket TTS ONNX INT8, 24kHz) berbasis dataset LEMAS dengan vokal pria berwibawa.",
        "length_scale": 1.0,
        "noise_scale": 0.3,
        "noise_scale_dp": 0.3,
    },
}
SPEAKER_CONFIGS["juminten"] = SPEAKER_CONFIGS["JV-00264"]
SPEAKER_CONFIGS["asep"] = SPEAKER_CONFIGS["SU-00060"]

STYLE_MODIFIERS = {
    "natural": {"len": 1.0, "noise": 1.0, "dp": 1.0},
    "cheerful": {"len": 0.92, "noise": 1.25, "dp": 1.20},
    "formal": {"len": 1.04, "noise": 0.85, "dp": 0.90},
    "calm": {"len": 1.12, "noise": 0.75, "dp": 0.85},
    "expressive": {"len": 0.94, "noise": 1.30, "dp": 1.25},
}

SPEAKERS = [
    {"id": k, "name": v["name"], "lang": v["lang"], "gender": v["gender"], "desc": v["desc"]}
    for k, v in SPEAKER_CONFIGS.items() if k not in ("juminten", "asep")
]
EDGE_TTS_VOICE_PREFIX = "edge-tts:"
EDGE_TTS_VOICES = {
    "id-ID-GadisNeural": {"name": "Gadis Neural (Edge TTS · Online)", "lang": "id-ID", "gender": "female"},
    "id-ID-ArdiNeural": {"name": "Ardi Neural (Edge TTS · Online)", "lang": "id-ID", "gender": "male"},
}
EDGE_TTS_STYLE_ADJUSTMENTS = {
    "natural": (0, 0),
    "cheerful": (5, 8),
    "formal": (-4, -2),
    "calm": (-8, -6),
    "expressive": (8, 12),
}
SPEAKERS.extend(
    {
        "id": f"{EDGE_TTS_VOICE_PREFIX}{voice_id}",
        **voice,
        "desc": "Suara Neural Edge; memerlukan internet dan mengirim teks ke layanan Microsoft.",
        "engine": "edge-tts",
    }
    for voice_id, voice in EDGE_TTS_VOICES.items()
)

PORT = int(os.environ.get("EDUVIS_TTS_PORT", "18766"))
AUDIO_CACHE = {}  # In-memory LRU cache for ultra-low latency TTS


def synthesize_edge_tts_audio(text, voice_id, style="natural", speed=1.0):
    if voice_id not in EDGE_TTS_VOICES:
        raise EdgeTTSVoiceError(f"Voice Edge TTS tidak didukung: {voice_id}")

    try:
        import edge_tts
    except ImportError as error:
        raise EdgeTTSUnavailableError(
            "Runtime Edge TTS belum terpasang. Jalankan "
            ".venv_tts/bin/python3 -m pip install -r requirements-edge-tts.txt."
        ) from error

    rate, pitch = edge_tts_settings(style, speed)

    async def collect_audio():
        communicate = edge_tts.Communicate(text, voice_id, rate=rate, pitch=pitch)
        audio = bytearray()
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                audio.extend(chunk.get("data", b""))
        return bytes(audio)

    audio_bytes = asyncio.run(collect_audio())
    if len(audio_bytes) < 100:
        raise RuntimeError("Edge TTS tidak menghasilkan audio yang valid.")
    return audio_bytes


def edge_tts_settings(style, speed):
    speed_value = max(0.5, min(2.0, float(speed)))
    rate_adjustment, pitch_adjustment = EDGE_TTS_STYLE_ADJUSTMENTS.get(
        str(style).lower(),
        EDGE_TTS_STYLE_ADJUSTMENTS["natural"],
    )
    rate_percent = max(-50, min(100, round((speed_value - 1.0) * 100) + rate_adjustment))
    return f"{rate_percent:+d}%", f"{pitch_adjustment:+d}Hz"

class TTSRequestHandler(BaseHTTPRequestHandler):
    timeout = 60

    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path == "/api/health":
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            ready = MODEL_FILE.exists() and MODEL_FILE.stat().st_size > 300_000_000
            rvc_available = (ROOT_DIR / "models" / "rvc" / "jokowi" / "model.pth").is_file() and (ROOT_DIR / "rmvpe.pt").is_file()
            rvc_prabowo_available = (ROOT_DIR / "models" / "rvc" / "prabowo" / "model.pth").is_file() and (ROOT_DIR / "rmvpe.pt").is_file()
            resp = {
                "status": "ok",
                "model_ready": ready,
                "synthesizer_ready": SYNTHESIZER is not None and not SYNTHESIZER_LOADING,
                "synthesizer_loading": SYNTHESIZER_LOADING,
                "vits_runtime_ready": importlib.util.find_spec("torch") is not None
                and importlib.util.find_spec("TTS") is not None
                and g2p is not None,
                "g2p_error": str(G2P_INIT_ERROR) if G2P_INIT_ERROR else None,
                "rvc_available": rvc_available,
                "rvc_prabowo_available": rvc_prabowo_available,
                "rvc_ready": len(RVC_CONVERTERS) > 0,
                "piper_model_ready": PIPER_MODEL_FILE.is_file() and PIPER_CONFIG_FILE.is_file(),
                "piper_voice_ready": PIPER_VOICE is not None,
                "edge_tts_available": importlib.util.find_spec("edge_tts") is not None,
                "mengetik_model_ready": (MENGETIK_MODEL_DIR / "bundle.json").is_file(),
                "mengetik_engine_ready": MENGETIK_ENGINE is not None,
                "asr_model_ready": (ASR_MODEL_DIR / "tokens.txt").is_file(),
                "asr_runtime_ready": importlib.util.find_spec("sherpa_onnx") is not None,
                "asr_engine_ready": ASR_ENGINE is not None,
                "model_path": str(MODEL_FILE),
                "model_size_mb": round(MODEL_FILE.stat().st_size / (1024 * 1024), 1) if MODEL_FILE.exists() else 0,
                "model_target_mb": 329.0
            }
            self.wfile.write(json.dumps(resp).encode("utf-8"))
            return

        elif path == "/api/speakers":
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(SPEAKERS).encode("utf-8"))
            return

        elif path == "/api/tts":
            text = query.get("text", [""])[0]
            speaker = query.get("speaker", ["gadis"])[0]
            engine = query.get("engine", ["local"])[0]
            voice = query.get("voice", [""])[0]
            style = query.get("style", ["natural"])[0]
            try:
                speed = float(query.get("speed", ["1.0"])[0])
            except (ValueError, TypeError):
                speed = 1.0
            self.handle_tts(text, speaker, style=style, speed=speed, engine=engine, voice=voice)
            return

        else:
            # Serve static files from ROOT_DIR (e.g. tts_studio_lokal.html, gemini_live.html, images)
            clean_path = path.lstrip("/")
            if not clean_path:
                clean_path = "tts_studio_lokal.html"
            file_path = (ROOT_DIR / clean_path).resolve()
            if file_path.is_file() and (ROOT_DIR in file_path.parents or file_path == ROOT_DIR):
                ext = file_path.suffix.lower()
                mime_types = {
                    ".html": "text/html; charset=utf-8",
                    ".js": "application/javascript; charset=utf-8",
                    ".css": "text/css; charset=utf-8",
                    ".json": "application/json",
                    ".png": "image/png",
                    ".jpg": "image/jpeg",
                    ".jpeg": "image/jpeg",
                    ".svg": "image/svg+xml",
                    ".ico": "image/x-icon",
                    ".wav": "audio/wav",
                    ".mp3": "audio/mpeg",
                    ".webmanifest": "application/manifest+json",
                }
                content_type = mime_types.get(ext, "application/octet-stream")
                try:
                    content = file_path.read_bytes()
                    self.send_response(200)
                    self._send_cors_headers()
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Length", str(len(content)))
                    if ext in {".html", ".js"}:
                        self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(content)
                    return
                except Exception as e:
                    self.send_response(500)
                    self._send_cors_headers()
                    self.end_headers()
                    self.wfile.write(str(e).encode())
                    return
            self.send_response(404)
            self._send_cors_headers()
            self.end_headers()
            self.wfile.write(b"Not Found")

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/tts":
            try:
                content_length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self.send_response(400)
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(b'{"error":"Invalid Content-Length"}')
                return
            if content_length < 0 or content_length > 2 * 1024 * 1024:
                self.send_response(413 if content_length > 2 * 1024 * 1024 else 400)
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(b'{"error":"Invalid Content-Length"}')
                return
            body = self.rfile.read(content_length) if content_length > 0 else b""
            try:
                data = json.loads(body.decode("utf-8"))
                if not isinstance(data, dict):
                    data = {}
                text = str(data.get("text") or "")
                speaker = str(data.get("speaker") or "gadis")
                engine = str(data.get("engine") or "local")
                voice = str(data.get("voice") or "")
                style = str(data.get("style") or "natural")
                speed = float(data.get("speed") if data.get("speed") is not None else 1.0)
            except Exception:
                text = ""
                speaker = "gadis"
                engine = "local"
                voice = ""
                style = "natural"
                speed = 1.0
            self.handle_tts(text, speaker, style=style, speed=speed, engine=engine, voice=voice)
        elif parsed.path == "/api/stt":
            self.handle_stt()
        else:
            self.send_response(404)
            self._send_cors_headers()
            self.end_headers()
            self.wfile.write(b"Not Found")

    def handle_tts(self, text, speaker="gadis", style="natural", speed=1.0, engine="local", voice=""):
        if not text:
            self.send_response(400)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": "Parameter text diperlukan"}).encode("utf-8"))
            return

        if engine == "edge-tts" or speaker.startswith(EDGE_TTS_VOICE_PREFIX):
            edge_voice = voice or (
                speaker[len(EDGE_TTS_VOICE_PREFIX):]
                if speaker.startswith(EDGE_TTS_VOICE_PREFIX)
                else speaker
            )
            self.handle_edge_tts(text, voice=edge_voice, style=style, speed=speed)
            return
        if engine != "local":
            self.send_response(400)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": f"Engine TTS tidak dikenal: {engine}"}).encode("utf-8"))
            return

        if speaker == "piper-news":
            self.handle_piper_tts(text, style=style, speed=speed)
            return

        if speaker in MENGETIK_VOICE_MAP:
            self.handle_mengetik_tts(text, speaker=speaker, style=style, speed=speed)
            return

        if g2p is None:
            self.send_response(503)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps({
                    "error": (
                        "G2P Indonesia belum siap; jalankan "
                        "scripts/setup_local_tts.py lalu mulai ulang TTS."
                    ),
                    "detail": str(G2P_INIT_ERROR) if G2P_INIT_ERROR else None,
                }).encode("utf-8")
            )
            return

        cfg = SPEAKER_CONFIGS.get(speaker, SPEAKER_CONFIGS.get("gadis"))
        target_speaker_idx = cfg["speaker_idx"]

        style_mod = STYLE_MODIFIERS.get(style.lower(), STYLE_MODIFIERS["natural"])
        target_len = float(cfg["length_scale"] * style_mod["len"] / max(0.5, min(2.0, float(speed))))
        target_noise = float(cfg["noise_scale"] * style_mod["noise"])
        target_dp = float(cfg["noise_scale_dp"] * style_mod["dp"])

        cache_key = (speaker, style.lower(), round(float(speed), 2), text.strip())
        cached_audio = cache_get(cache_key)
        if cached_audio is not None:
            audio_bytes = cached_audio
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio_bytes)))
            self.end_headers()
            self.wfile.write(audio_bytes)
            return

        if not MODEL_FILE.exists() or MODEL_FILE.stat().st_size < 300_000_000:
            self.send_response(503)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            downloaded = round(MODEL_FILE.stat().st_size / (1024 * 1024), 1) if MODEL_FILE.exists() else 0
            self.wfile.write(json.dumps({"error": f"Model TTS Indonesia sedang diunduh ({downloaded}/329 MB)..."}).encode("utf-8"))
            return

        try:
            normalized = text_normalization(text)
            chunks = split_text_for_tts(normalized, max_chars=220)
            if not chunks:
                raise ValueError("Teks kosong setelah normalisasi.")
            with G2P_LOCK:
                chunk_phonemes = [g2p(chunk) for chunk in chunks]
            phonemes = " ".join(chunk_phonemes)

            if SYNTHESIZER_LOADING and target_speaker_idx in ("jokowi", "prabowo"):
                SYNTHESIZER_READY_EVENT.wait(timeout=12.0)
            if SYNTHESIZER_LOADING and SYNTHESIZER is None:
                self.send_response(503)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": "Model TTS sedang disiapkan; coba lagi sebentar."}).encode("utf-8"))
                return
            synth = get_synthesizer() if SYNTHESIZER is None else SYNTHESIZER

            audio_bytes = None
            if synth is not None:
                import torch
                with SYNTHESIS_LOCK:
                    with torch.inference_mode():
                        if hasattr(synth, "tts_model") and synth.tts_model is not None:
                            synth.tts_model.length_scale = target_len
                            synth.tts_model.noise_scale = target_noise
                            synth.tts_model.noise_scale_dp = target_dp
                        if target_speaker_idx == "jokowi":
                            # Pastikan parameter length_scale & noise selalu identik dengan Gemini Live
                            synth.tts_model.length_scale = float(cfg["length_scale"] / max(0.5, min(2.0, float(speed))))
                            synth.tts_model.noise_scale = float(cfg["noise_scale"])
                            synth.tts_model.noise_scale_dp = float(cfg["noise_scale_dp"])
                            vits_spk = "ardi"
                        elif target_speaker_idx == "prabowo":
                            synth.tts_model.length_scale = float(cfg["length_scale"] / max(0.5, min(2.0, float(speed))))
                            synth.tts_model.noise_scale = float(cfg["noise_scale"])
                            synth.tts_model.noise_scale_dp = float(cfg["noise_scale_dp"])
                            vits_spk = "wibowo"
                        else:
                            vits_spk = target_speaker_idx
                        wav_segments = [
                            synth.tts(chunk_ph, speaker_name=vits_spk, split_sentences=False)
                            for chunk_ph in chunk_phonemes
                            if chunk_ph and chunk_ph.strip()
                        ]
                        wav = stitch_audio_segments(wav_segments, sample_rate=22050, pause_ms=180)
                    if target_speaker_idx in ("jokowi", "prabowo"):
                        rvc = get_rvc_converter(target_speaker_idx)
                        if rvc is not None:
                            try:
                                with torch.no_grad():
                                    if target_speaker_idx == "jokowi":
                                        rvc_wav, rvc_sr = rvc.convert(
                                            wav,
                                            sr=22050,
                                            f0_up_key=0,
                                            index_rate=0.50,
                                            filter_radius=3,
                                            rms_mix_rate=0.35,
                                            protect=0.45,
                                            target_f0_hz=178.0,
                                        )
                                    else: # prabowo
                                        rvc_wav, rvc_sr = rvc.convert(
                                            wav,
                                            sr=22050,
                                            f0_up_key=0,
                                            index_rate=0.65,
                                            filter_radius=3,
                                            rms_mix_rate=0.30,
                                            protect=0.33,
                                            target_f0_hz=None,
                                        )
                                audio_bytes = master_audio_to_bytes(rvc_wav, sample_rate=rvc_sr)
                            except Exception as e:
                                import traceback
                                print(f"Error inferensi RVC {target_speaker_idx}: {e}")
                                traceback.print_exc()
                                audio_bytes = master_audio_to_bytes(wav)
                        else:
                            audio_bytes = master_audio_to_bytes(wav)
                    else:
                        audio_bytes = master_audio_to_bytes(wav)
            else:
                with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
                    out_wav = tmp.name
                if target_speaker_idx == "jokowi":
                    cli_spk = "ardi"
                elif target_speaker_idx in ("orator", "prabowo"):
                    cli_spk = "wibowo"
                elif target_speaker_idx in ("lala", "mimi", "dewi"):
                    cli_spk = "gadis"
                elif target_speaker_idx == "kiki":
                    cli_spk = "ardi"
                else:
                    cli_spk = target_speaker_idx
                cmd = [
                    str(BIN_TTS.resolve()),
                    "--text", phonemes,
                    "--model_path", str(MODEL_FILE.resolve()),
                    "--config_path", str(CONFIG_FILE.resolve()),
                    "--speaker_idx", cli_spk,
                    "--out_path", out_wav
                ]
                env = os.environ.copy()
                env["MPLCONFIGDIR"] = "/tmp/matplotlib"
                env["NUMBA_CACHE_DIR"] = "/tmp/numba"
                try:
                    res = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=60)
                    if res.returncode != 0 or not os.path.exists(out_wav):
                        err_msg = res.stderr or res.stdout or "Gagal inferensi audio"
                        self.send_response(500)
                        self._send_cors_headers()
                        self.send_header("Content-Type", "application/json")
                        self.end_headers()
                        self.wfile.write(json.dumps({"error": err_msg}).encode("utf-8"))
                        return
                    try:
                        import numpy as np
                        import scipy.io.wavfile
                        sr, raw_data = scipy.io.wavfile.read(out_wav)
                        if raw_data.dtype == np.uint8:
                            cli_wav = (raw_data.astype(np.float32) - 128.0) / 128.0
                        elif np.issubdtype(raw_data.dtype, np.integer):
                            info = np.iinfo(raw_data.dtype)
                            cli_wav = raw_data.astype(np.float32) / max(abs(info.min), info.max)
                        else:
                            cli_wav = raw_data.astype(np.float32)
                        if target_speaker_idx in ("jokowi", "prabowo"):
                            rvc = get_rvc_converter(target_speaker_idx)
                            if rvc is not None:
                                import torch
                                with SYNTHESIS_LOCK:
                                    with torch.no_grad():
                                        if target_speaker_idx == "jokowi":
                                            rvc_wav, rvc_sr = rvc.convert(
                                                cli_wav,
                                                sr=sr,
                                                f0_up_key=0,
                                                index_rate=0.50,
                                                filter_radius=3,
                                                rms_mix_rate=0.35,
                                                protect=0.45,
                                                target_f0_hz=178.0,
                                            )
                                        else:
                                            rvc_wav, rvc_sr = rvc.convert(
                                                cli_wav,
                                                sr=sr,
                                                f0_up_key=0,
                                                index_rate=0.65,
                                                filter_radius=3,
                                                rms_mix_rate=0.30,
                                                protect=0.33,
                                                target_f0_hz=None,
                                            )
                                        audio_bytes = master_audio_to_bytes(rvc_wav, sample_rate=rvc_sr)
                            else:
                                audio_bytes = master_audio_to_bytes(cli_wav, sample_rate=sr)
                        else:
                            audio_bytes = master_audio_to_bytes(cli_wav, sample_rate=sr)
                    except Exception:
                        with open(out_wav, "rb") as f:
                            audio_bytes = f.read()
                finally:
                    try:
                        os.remove(out_wav)
                    except OSError:
                        pass

            cache_set(cache_key, audio_bytes)

            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio_bytes)))
            self.end_headers()
            self.wfile.write(audio_bytes)

        except Exception as e:
            self.send_response(500)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))

    def handle_edge_tts(self, text, voice, style="natural", speed=1.0):
        if voice not in EDGE_TTS_VOICES and voice.startswith(EDGE_TTS_VOICE_PREFIX):
            voice = voice[len(EDGE_TTS_VOICE_PREFIX):]
        if voice not in EDGE_TTS_VOICES:
            self.send_response(400)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": f"Voice Edge TTS tidak didukung: {voice}"}).encode("utf-8"))
            return

        speed_value = max(0.5, min(2.0, float(speed)))
        rate, pitch = edge_tts_settings(style, speed_value)
        cache_key = ("edge-tts", voice, rate, pitch, text.strip())
        audio_bytes = cache_get(cache_key)

        if audio_bytes is None:
            try:
                audio_bytes = synthesize_edge_tts_audio(text, voice, style=style, speed=speed_value)
                cache_set(cache_key, audio_bytes)
            except EdgeTTSUnavailableError as error:
                self.send_response(503)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(error)}).encode("utf-8"))
                return
            except EdgeTTSVoiceError as error:
                self.send_response(400)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(error)}).encode("utf-8"))
                return
            except Exception as error:
                print(f"Gagal meminta audio ke layanan Edge TTS: {error}", file=sys.stderr)
                self.send_response(502)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": f"Gagal sintesis Edge TTS: {error}"}).encode("utf-8"))
                return

        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Content-Length", str(len(audio_bytes)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(audio_bytes)

    def handle_piper_tts(self, text, style="natural", speed=1.0):
        style_key = style.lower()
        style_mod = STYLE_MODIFIERS.get(style_key, STYLE_MODIFIERS["natural"])
        speed_value = max(0.5, min(2.0, float(speed)))
        cache_key = ("piper-news", style_key, round(speed_value, 2), text.strip())

        audio_bytes = cache_get(cache_key)
        if audio_bytes is None:
            try:
                voice = get_piper_voice()
                from piper import SynthesisConfig

                cfg = SPEAKER_CONFIGS["piper-news"]
                synthesis_config = SynthesisConfig(
                    length_scale=cfg["length_scale"] * style_mod["len"] / speed_value,
                    noise_scale=cfg["noise_scale"] * style_mod["noise"],
                    noise_w_scale=cfg["noise_scale_dp"] * style_mod["dp"],
                )
                audio_buffer = io.BytesIO()
                with PIPER_SYNTHESIS_LOCK:
                    with wave.open(audio_buffer, "wb") as wav_file:
                        voice.synthesize_wav(
                            text_normalization(text),
                            wav_file,
                            syn_config=synthesis_config,
                        )
                audio_bytes = audio_buffer.getvalue()
                if len(audio_bytes) <= 44 or audio_bytes[:4] != b"RIFF":
                    raise RuntimeError("Piper tidak menghasilkan file WAV yang valid.")
                audio_bytes = normalize_piper_wav(audio_bytes)

                cache_set(cache_key, audio_bytes)
            except PiperUnavailableError as error:
                self.send_response(503)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(error)}).encode("utf-8"))
                return
            except Exception as error:
                self.send_response(500)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": f"Gagal sintesis Piper: {error}"}).encode("utf-8"))
                return

        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio_bytes)))
        self.end_headers()
        self.wfile.write(audio_bytes)

    def handle_mengetik_tts(self, text, speaker="mengetik-id", style="natural", speed=1.0):
        style_key = style.lower()
        speed_value = max(0.5, min(2.0, float(speed)))
        cache_key = (speaker, style_key, round(speed_value, 2), text.strip())

        audio_bytes = cache_get(cache_key)
        if audio_bytes is None:
            try:
                engine = get_mengetik_engine()
                voice_wav = MENGETIK_VOICE_MAP.get(speaker)
                if not voice_wav or not voice_wav.is_file():
                    fallback_candidates = [
                        ROOT_DIR / "sampel_suara_dewi.wav",
                        ROOT_DIR / "sampel_suara_orator.wav",
                        ROOT_DIR / "test_gadis.wav",
                    ]
                    voice_wav = next((p for p in fallback_candidates if p.is_file()), None)
                if voice_wav is None:
                    raise MengetikUnavailableError("Audio referensi suara untuk Mengetik Pocket TTS tidak ditemukan.")

                temp = 0.35 if style_key in ("cheerful", "expressive") else (0.25 if style_key == "calm" else 0.3)
                normalized_text = text_normalization(text)
                chunks = split_text_for_tts(normalized_text, max_chars=170)
                if not chunks:
                    raise MengetikUnavailableError("Teks untuk Mengetik Pocket TTS kosong setelah normalisasi.")
                wav_segments = []
                sr = 24000
                for chunk in chunks:
                    seg_wav, seg_sr = engine.synthesize(chunk, voice_wav_path=voice_wav, temperature=temp)
                    sr = seg_sr
                    wav_segments.append(seg_wav)
                stitched = stitch_audio_segments(wav_segments, sample_rate=sr, pause_ms=180)
                if abs(speed_value - 1.0) > 0.03:
                    stitched = time_stretch_mono(stitched, speed_value, sample_rate=sr)
                audio_bytes = master_audio_to_bytes(stitched, sample_rate=sr)

                cache_set(cache_key, audio_bytes)
            except MengetikUnavailableError as error:
                self.send_response(503)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(error)}).encode("utf-8"))
                return
            except Exception as error:
                import traceback
                traceback.print_exc()
                self.send_response(500)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": f"Gagal sintesis Mengetik Pocket TTS: {error}"}).encode("utf-8"))
                return

        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio_bytes)))
        self.end_headers()
        self.wfile.write(audio_bytes)

    def handle_stt(self):
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            if content_length <= 0 or content_length > 25 * 1024 * 1024:
                self.send_response(400)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": "Body audio WAV tidak valid atau terlalu besar."}).encode("utf-8"))
                return

            body = self.rfile.read(content_length)
            content_type = (self.headers.get("Content-Type") or "").lower()
            if "application/json" in content_type:
                import base64
                payload = json.loads(body.decode("utf-8"))
                b64 = payload.get("audio_base64") or ""
                if "," in b64:
                    b64 = b64.split(",", 1)[1]
                audio_bytes = base64.b64decode(b64)
            else:
                audio_bytes = body

            asr = get_asr_engine()
            transcript = asr.transcribe_wav_bytes(audio_bytes)
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({
                "text": transcript,
                "engine": "sherpa-onnx-zipformer2-id",
                "offline": True,
            }).encode("utf-8"))
        except AsrUnavailableError as error:
            self.send_response(503)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(error)}).encode("utf-8"))
        except Exception as error:
            import traceback
            traceback.print_exc()
            self.send_response(500)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": f"Gagal transkripsi ASR lokal: {error}"}).encode("utf-8"))

class ReusableHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def server_bind(self):
        import socket
        self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        super().server_bind()

def main():
    global SYNTHESIZER_LOADING
    server_address = ("127.0.0.1", PORT)
    httpd = ReusableHTTPServer(server_address, TTSRequestHandler)
    print(f"🚀 EduVis Local TTS Indonesia Server aktif di http://127.0.0.1:{PORT}")
    print(f"📌 Health: http://127.0.0.1:{PORT}/api/health")
    print(f"📌 Speakers: http://127.0.0.1:{PORT}/api/speakers")
    if MODEL_FILE.exists() and MODEL_FILE.stat().st_size > 300_000_000:
        SYNTHESIZER_LOADING = True
        threading.Thread(
            target=warm_synthesizer,
            name="tts-model-warmup",
            daemon=True,
        ).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nServer dihentikan.")
        httpd.server_close()

def warm_synthesizer():
    global SYNTHESIZER_LOADING
    try:
        get_synthesizer()
    finally:
        SYNTHESIZER_LOADING = False
        SYNTHESIZER_READY_EVENT.set()

if __name__ == "__main__":
    main()
