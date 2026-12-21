"""Benchmark the English Tears of Steel soundtrack against Blender's SRT."""

import json
import re
import subprocess
import time
import wave
from pathlib import Path


def words(text):
    return re.findall(r"[a-z0-9]+", re.sub("<[^>]+>", "", text.lower()))


def distance(ref, hyp):
    row = list(range(len(hyp) + 1))
    for i, word in enumerate(ref, 1):
        next_row = [i]
        for j, guess in enumerate(hyp, 1):
            next_row.append(min(row[j] + 1, next_row[-1] + 1, row[j - 1] + (word != guess)))
        row = next_row
    return row[-1]


def score(name, segments, seconds):
    srt = Path("tos.srt").read_text(encoding="utf-8-sig")
    cues = re.split(r"\n\s*\n", srt.strip())
    ref = words(" ".join(" ".join(c.splitlines()[2:]) for c in cues))
    hyp = words(" ".join(line for _, _, line in segments))
    errors = distance(ref, hyp)
    with wave.open("tos.wav") as wav:
        duration = wav.getnframes() / wav.getframerate()
    # The last reference line ends at 09:27. Allow three seconds of drift.
    tail = sum(len(words(line)) for start, _, line in segments if start >= 570)
    before_tail = words(" ".join(line for start, _, line in segments if start < 570))
    stats = dict(
        seconds=seconds, duration=duration, rtf=seconds / duration,
        cues=len(cues), reference=len(ref), output=len(hyp),
        errors=errors, wer=errors / len(ref), tail_words=tail,
        wer_before_tail=distance(ref, before_tail) / len(ref),
    )
    print(name, stats, flush=True)
    Path(name + ".json").write_text(
        json.dumps(dict(stats=stats, segments=segments), indent=2), encoding="utf-8"
    )


def cpp(vad=False, sensitive=False, independent=False):
    name = "tos-cpp-vad" if vad else "tos-cpp"
    flags = ["--vad", "-vm", "silero.bin"] if vad else []
    if independent:
        name += "-independent"
        flags.extend(["-mc", "0"])
    if sensitive:
        name += "-sensitive"
        flags.extend(["-vt", "0.2", "-vspd", "120", "-vsd", "700", "-vp", "400"])
    start = time.perf_counter()
    with Path(name + ".log").open("w") as log:
        subprocess.run(
            [str(Path("whisper/Release/whisper-cli.exe").resolve()), "-m", "small.bin", "-l", "en",
             "-t", "4", "-bs", "5", "-oj", "-of", name + "-raw", "-f", "tos.wav", *flags],
            stdout=subprocess.DEVNULL, stderr=log, check=True,
        )
    elapsed = time.perf_counter() - start
    data = json.loads(Path(name + "-raw.json").read_text(encoding="utf-8"))
    score(name, [(s["offsets"]["from"] / 1000, s["offsets"]["to"] / 1000,
                       s["text"]) for s in data["transcription"]], elapsed)


def faster(vad, sensitive=False, independent=False):
    import numpy as np
    from faster_whisper import WhisperModel

    start = time.perf_counter()
    with wave.open("tos.wav") as wav:
        assert wav.getparams()[:3] == (1, 2, 16000)
        audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
    model = WhisperModel("faster-small", device="cpu", compute_type="int8",
                         cpu_threads=4, local_files_only=True)
    options = {}
    if sensitive:
        options["vad_parameters"] = dict(threshold=0.2, min_speech_duration_ms=120,
                                         min_silence_duration_ms=700, speech_pad_ms=400)
    segments, _ = model.transcribe(audio.astype(np.float32) / 32768, language="en",
                                   beam_size=5, word_timestamps=True, vad_filter=vad,
                                   condition_on_previous_text=not independent, **options)
    result = [(s.start, s.end, s.text) for s in segments]
    name = "tos-faster-vad" if vad else "tos-faster"
    if independent:
        name += "-independent"
    score(name + ("-sensitive" if sensitive else ""), result, time.perf_counter() - start)


if __name__ == "__main__":
    cpp()
    faster(False)
    faster(True)
    faster(True, True)
    cpp(independent=True)
    faster(False, independent=True)
    if Path("silero.bin").exists():
        cpp(True)
        cpp(True, True)
