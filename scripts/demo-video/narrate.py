"""Speaks the demo video's narration, from narration.json:

    pip install kokoro-onnx soundfile
    python3 scripts/demo-video/narrate.py <work-dir>

The voice is "Heart" (af_heart) of Kokoro, an open text-to-speech model (Apache 2.0) that runs on
this computer. It needs kokoro-v1.0.onnx and voices-v1.0.bin in the work dir, from
https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0

Reads <work-dir>/starts.json (when each scene starts, and the length of the video) and writes
<work-dir>/narration.wav (48 kHz mono). Times in narration.json count from the scene's start.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro
from scipy.signal import resample_poly

SR = 48000
GAP = 0.25  # at least this long between two lines
# How to say what the model would spell out.
SAY = {"TypeToTeX": "tˈaɪp tə tˈɛk", "LaTeX": "lˈeɪtɛk", "TeX": "tˈɛk"}

work = Path(sys.argv[1])
times = json.loads((work / "starts.json").read_text())
lines = json.loads(Path(__file__).with_name("narration.json").read_text())
voice = Kokoro(str(work / "kokoro-v1.0.onnx"), str(work / "voices-v1.0.bin"))


def speak(text):
    sounds = ""
    for part in re.split(rf"\b({'|'.join(SAY)})\b", text):
        if part in SAY:
            sounds = f"{sounds.rstrip()} {SAY[part]}"
        elif part:
            spoken = voice.tokenizer.phonemize(part, "en-us") if re.search(r"\w", part) else part.strip()
            sounds += spoken if part[0] in ".,:?!" else f" {spoken}"
    audio, rate = voice.create(sounds.strip(), voice="af_heart", speed=1.0, is_phonemes=True)
    heard = np.flatnonzero(np.abs(audio) > 0.004)
    audio = audio[max(0, heard[0] - 200): heard[-1] + 1500]
    return resample_poly(audio, SR // rate, 1)


out = np.zeros(int(times["length"] * SR))
spoken = sorted((times["starts"][scene] + at, text) for scene, said in lines.items() if scene in times["starts"] for at, text in said)
free, late = 0.0, []
for at, text in spoken:
    audio = speak(text)
    if at < free:
        late.append(f"{free - at:.1f} s too late: {text}")
        at = free
    i = int(at * SR)
    part = audio[: len(out) - i]
    out[i: i + len(part)] += part
    free = at + len(audio) / SR + GAP
    print(f"{at:6.1f} – {free - GAP:6.1f}  {text}")
sf.write(work / "narration.wav", out / np.abs(out).max() * 0.89, SR, subtype="PCM_16")
print("\n".join(late) or "every line fits")
