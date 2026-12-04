"""Thin wrappers around the audio models. Imports are lazy so the API starts fast."""

from functools import lru_cache
from pathlib import Path

from app.schema import Chord


@lru_cache(maxsize=1)
def _chord_ensemble():
    from lv_chordia.chord_recognition import load_ensemble
    return load_ensemble()


@lru_cache(maxsize=1)
def _beat_model():
    from beat_this.inference import File2Beats
    return File2Beats(checkpoint_path="final0", device="cpu", dbn=False)


def recognize_chords(wav: Path) -> list[Chord]:
    from lv_chordia.chord_recognition import recognize_with_ensemble
    return [Chord(start=c["start_time"], end=c["end_time"], label=c["chord"])
            for c in recognize_with_ensemble(_chord_ensemble(), str(wav))]


def track_beats(wav: Path) -> tuple[list[float], list[float]]:
    """Return (beat times, downbeat times) in seconds."""
    beats, downbeats = _beat_model()(str(wav))
    return [round(float(b), 3) for b in beats], [round(float(b), 3) for b in downbeats]


def tuning_cents(wav: Path) -> int:
    import librosa
    samples, rate = librosa.load(wav, sr=22050, mono=True)
    return round(float(librosa.estimate_tuning(y=samples, sr=rate)) * 100)


WHISPER = "mlx-community/whisper-large-v3-turbo"
SAMPLE_RATE = 16000


@lru_cache(maxsize=1)
def _separator():
    from demucs_mlx.api import Separator
    return Separator(model="htdemucs")


def separate_vocals(wav: Path, target: Path) -> None:
    """Write the isolated singing voice of a mix to target (at the separator's sample rate)."""
    import numpy as np
    import soundfile
    separator = _separator()
    _, stems = separator.separate(str(wav))
    soundfile.write(target, np.asarray(stems["vocals"]).T, separator.samplerate)


def _whisper_model():
    import mlx.core as mx
    from mlx_whisper.transcribe import ModelHolder
    return ModelHolder.get_model(WHISPER, mx.float16)


def _mel(clip):
    """The first 30 seconds of audio as the Whisper model's input, plus its length in frames."""
    import mlx.core as mx
    from mlx_whisper.audio import N_FRAMES, N_SAMPLES, log_mel_spectrogram, pad_or_trim
    mel = log_mel_spectrogram(clip, n_mels=_whisper_model().dims.n_mels, padding=N_SAMPLES)
    frames = min(len(clip) // 160, N_FRAMES)
    return pad_or_trim(mel[:frames], N_FRAMES, axis=-2).astype(mx.float16), frames


def detect_language(clip) -> str:
    _, scores = _whisper_model().detect_language(_mel(clip)[0])
    return max(scores, key=scores.get)


def transcribe(vocals, language: str, hint: str | None = None) -> list[dict]:
    import mlx_whisper
    result = mlx_whisper.transcribe(vocals, path_or_hf_repo=WHISPER, language=language, word_timestamps=True,
                                    condition_on_previous_text=False, initial_prompt=hint)
    keys = ("start", "end", "text", "no_speech_prob", "avg_logprob", "compression_ratio")
    return [{**{k: s[k] for k in keys},
             "words": [{"word": w["word"], "start": float(w["start"]), "end": float(w["end"])} for w in s["words"]]}
            for s in result["segments"]]


def force_align(clip, text: str, language: str) -> list[tuple[str, float, float]]:
    """Time known text inside a clip of at most 30 s, using Whisper's attention over the audio."""
    from mlx_whisper.timing import find_alignment
    from mlx_whisper.tokenizer import get_tokenizer
    model = _whisper_model()
    tokenizer = get_tokenizer(model.is_multilingual, num_languages=model.num_languages,
                              language=language, task="transcribe")
    mel, frames = _mel(clip)
    spaced = text if language in ("ja", "zh", "yue") else " " + text
    return [(w.word, float(w.start), float(w.end))
            for w in find_alignment(model, tokenizer, tokenizer.encode(spaced), mel, frames)]


def release_memory() -> None:
    import mlx.core as mx
    mx.clear_cache()
