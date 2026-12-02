"""Read decoded PCM and return local Silero speech intervals."""

from bisect import bisect_right
from pathlib import Path
import sys
import wave

import numpy as np
from faster_whisper.vad import VadOptions, get_speech_timestamps

from premiere_audio import US, atomic_json, load_json


SAMPLE_RATE = 16000
LEVEL_FRAME = SAMPLE_RATE // 100
MAX_TAIL_TRIM = 12 * LEVEL_FRAME


def audible_ranges(samples):
    """Find sustained microphone sounds above the recording's background level."""
    frame_count = len(samples) // LEVEL_FRAME
    if not frame_count:
        return []
    frames = samples[:frame_count * LEVEL_FRAME].reshape(-1, LEVEL_FRAME)
    rms = np.sqrt(np.einsum("ij,ij->i", frames, frames) / LEVEL_FRAME)
    threshold = max(0.0056, 4 * np.percentile(rms, 20))
    edges = np.flatnonzero(np.diff(rms >= threshold, prepend=False, append=False))
    return [
        (start * LEVEL_FRAME, end * LEVEL_FRAME)
        for start, end in edges.reshape(-1, 2).tolist()
    ]


def refine_speech(speech, sounds):
    """Tighten quiet speech tails while retaining one level frame of margin."""
    sound_ends = [end for _, end in sounds]
    refined = []
    for span in speech:
        start, end = span["start"], span["end"]
        index = bisect_right(sound_ends, end) - 1
        if index >= 0:
            quiet_start = sound_ends[index]
            if start < quiet_start and 2 * LEVEL_FRAME <= end - quiet_start <= MAX_TAIL_TRIM:
                end = quiet_start + LEVEL_FRAME
        refined.append((start, end))
    return refined


def speech_ranges(wav, duration, options):
    with wave.open(wav, "rb") as audio:
        channels = audio.getnchannels()
        if audio.getsampwidth() != 2 or audio.getframerate() != 16000 or not 1 <= channels <= 8:
            raise ValueError("Çözümlenen ses biçimi desteklenmiyor.")
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").reshape(-1, channels)

    ranges = []
    for channel in samples.T:
        normalized = np.asarray(channel, dtype=np.float32) / 32768.0
        sounds = audible_ranges(normalized)
        speech = get_speech_timestamps(normalized, vad_options=options)
        ranges.extend(refine_speech(speech, sounds))

    merged = []
    for sample_start, sample_end in sorted(ranges):
        start = round(sample_start * US / SAMPLE_RATE)
        end = min(duration, round(sample_end * US / SAMPLE_RATE))
        if end <= start:
            continue
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(end, merged[-1][1])
        else:
            merged.append([start, end])
    return merged


def main():
    request = load_json(Path(sys.argv[1]))
    status = Path(request["status"])
    options = VadOptions(threshold=.35, min_speech_duration_ms=100, min_silence_duration_ms=96, speech_pad_ms=0)
    tasks = request["tasks"]
    for index, task in enumerate(tasks, start=1):
        atomic_json(status, {"message": f"Konuşma analizi · {index}/{len(tasks)}"})
        speech = speech_ranges(task["wav"], task["duration_us"], options)
        atomic_json(Path(task["result"]), {"speech_us": speech})
    atomic_json(status, {"message": "Yerel analiz tamamlandı."})


if __name__ == "__main__":
    main()
