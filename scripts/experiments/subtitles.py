"""Standalone Showrack pilot. Run from an isolated Windows working directory."""

import argparse
import json
import os
import re
import subprocess
import statistics
import time
import urllib.request
import wave
from pathlib import Path


LINES = [
    "I left the keys on the kitchen table.",
    "Which keys? The ones for the old blue car?",
    "No, the key to the station locker.",
    "We have to catch the last train at nine.",
    "Wait. Did you hear that?",
    "It was just the wind. Keep moving.",
    "The lights went out again.",
    "Can you give me a hand with this box?",
    "I thought you said it was empty.",
    "So did I.",
    "Whatever happens, do not open it.",
    "Then why is it ticking?",
]
MODEL = os.environ.get("PILOT_MODEL", "qwen3.5:4b")
CPU = os.environ.get("PILOT_CPU") == "1"


def save(name, value):
    Path(name + ".json").write_text(
        json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def record():
    save("lines", LINES)
    script = """
        $ErrorActionPreference='Stop'
        Add-Type -AssemblyName System.Speech
        $s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
        $f=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,16,1)
        $i=0
        foreach ($line in (Get-Content -Raw -Encoding UTF8 lines.json | ConvertFrom-Json)) {
            $s.SelectVoice(@('Microsoft David Desktop','Microsoft Zira Desktop')[$i % 2])
            $s.SetOutputToWaveFile((Join-Path $PWD "$i.wav"),$f)
            $s.Speak($line)
            $s.SetOutputToNull()
            $i++
        }
        $s.Dispose()
    """
    subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
        check=True,
    )
    reference = []
    with wave.open("dialog.wav", "wb") as out:
        out.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        for i, line in enumerate(LINES):
            out.writeframes(bytes(32000 if i in (0, 6) else 9600))
            with wave.open(f"{i}.wav", "rb") as src:
                assert src.getparams()[:3] == (1, 2, 16000)
                start = out.tell() / 16000
                out.writeframes(src.readframes(src.getnframes()))
                reference.append([start, out.tell() / 16000, line])
        out.writeframes(bytes(32000))
    save("reference", reference)


def evaluate(name, segments, seconds):
    def words(text):
        return re.findall("[a-z0-9]+", text.lower())

    def starts(cues):
        offset = 0
        result = {}
        for start, _, line in cues:
            result[offset] = start
            offset += len(words(line))
        return result

    ref = words(" ".join(LINES))
    hyp = words(" ".join(s[2] for s in segments))
    row = list(range(len(hyp) + 1))
    for i, word in enumerate(ref):
        nxt = [i + 1]
        for j, guess in enumerate(hyp, 1):
            nxt.append(min(row[j] + 1, nxt[-1] + 1, row[j - 1] + (word != guess)))
        row = nxt
    with wave.open("dialog.wav") as src:
        duration = src.getnframes() / src.getframerate()
    result = dict(
        duration=duration,
        seconds=seconds,
        rtf=seconds / duration,
        errors=row[-1],
        words=len(ref),
        wer=row[-1] / len(ref),
        count=len(segments),
    )
    # Word indices correspond only for a verbatim transcript.
    if ref == hyp:
        a = starts(json.loads(Path("reference.json").read_text(encoding="utf-8")))
        b = starts(segments)
        offsets = [abs(a[i] - b[i]) for i in a.keys() & b.keys()]
        if offsets:
            result.update(
                common_starts=len(offsets),
                median_start_error=statistics.median(offsets),
                max_start_error=max(offsets),
            )
    print(name, result, flush=True)
    save(name, dict(**result, segments=segments))


def transcribe():
    start = time.perf_counter()
    with Path("cpp.log").open("w") as log:
        subprocess.run(
            [
                "whisper/Release/whisper-cli.exe", "-m", "small.bin", "-l", "en",
                "-t", "4", "-oj", "-of", "cpp", "-f", "dialog.wav",
            ],
            stdout=subprocess.DEVNULL, stderr=log, check=True,
        )
    seconds = time.perf_counter() - start
    data = json.loads(Path("cpp.json").read_text(encoding="utf-8"))
    cues = [
        (s["offsets"]["from"] / 1000, s["offsets"]["to"] / 1000, s["text"])
        for s in data["transcription"]
    ]
    evaluate("whisper-cpp", cues, seconds)

    from faster_whisper import WhisperModel
    import numpy as np

    with wave.open("dialog.wav") as src:
        samples = np.frombuffer(src.readframes(src.getnframes()), dtype="<i2")
        audio = samples.astype(np.float32) / 32768
    start = time.perf_counter()
    model = WhisperModel(
        "faster-small", device="cpu", compute_type="int8",
        cpu_threads=4, local_files_only=True,
    )
    segments, _ = model.transcribe(
        audio, language="en", beam_size=5, word_timestamps=True
    )
    output = [(s.start, s.end, s.text) for s in segments]
    evaluate("faster-whisper", output, time.perf_counter() - start)


def post(url, payload, timeout):
    request = urllib.request.Request(
        url, json.dumps(payload).encode(), {"Content-Type": "application/json"}
    )
    start = time.perf_counter()
    with urllib.request.urlopen(request, timeout=timeout) as response:
        answer = json.load(response)
    return answer, time.perf_counter() - start


def validate(output, expected, key, field):
    if [x[key] for x in output] != list(expected) or not all(
        x[field].strip() for x in output
    ):
        raise ValueError("Invalid line positions or empty translation")


def lingarr():
    lines = [dict(position=i, line=line) for i, line in enumerate(LINES, 1)]
    payload = dict(
        arrMediaId=0,
        title="Station test",
        mediaType="Movie",
        sourceLanguage="en",
        targetLanguage="cs",
        lines=lines,
    )
    result, seconds = post(
        "http://127.0.0.1:19876/api/Translate/content", payload, timeout=760
    )
    validate(result, range(1, len(lines) + 1), "position", "line")
    save("lingarr", dict(seconds=seconds, output=result))
    print("lingarr", seconds, flush=True)


def translate(batch_size, label):
    stats = []
    output = []
    schema = {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {"id": {"type": "integer"}, "text": {"type": "string"}},
            "required": ["id", "text"],
        },
    }
    for index in range(0, len(LINES), batch_size):
        batch = LINES[index : index + batch_size]
        data = [{"id": i, "text": line} for i, line in enumerate(batch, index)]
        prompt = (
            "Translate English film subtitles into natural concise Czech. "
            "The two friends use informal singular speech. Keep all meaning. "
            "Return the same array with every id once, in order, changing only text. "
            "No notes."
        )
        options = dict(temperature=0, num_ctx=4096, num_predict=1400)
        if CPU:
            options.update(num_gpu=0, num_thread=4)
        payload = dict(
            model=MODEL, stream=False, think=False, format=schema,
            options=options, keep_alive=0 if CPU else "2m",
            messages=[
                dict(role="system", content=prompt),
                dict(role="user", content=json.dumps(data)),
            ],
        )
        answer, elapsed = post("http://127.0.0.1:11434/api/chat", payload, timeout=480)
        result = json.loads(answer["message"]["content"])
        validate(result, range(index, index + len(batch)), "id", "text")
        stats.append(dict(seconds=elapsed, load=answer["load_duration"] / 1e9))
        output.extend(result)
    name = f"ollama-{label}-{batch_size}"
    save(name, dict(model=MODEL, stats=stats, output=output))
    print(name, sum(x["seconds"] for x in stats), stats, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=["speech", "translate", "lingarr"])
    task = parser.parse_args().task
    if task == "speech":
        record()
        transcribe()
    elif task == "lingarr":
        lingarr()
    elif CPU:
        translate(12, "cpu")
    else:
        translate(12, "first")
        translate(12, "repeat")
        translate(4, "short")
