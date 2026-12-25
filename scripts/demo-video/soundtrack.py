"""Makes the demo video's soundtrack: an original, synthesised background track
plus a sound for every key, click, compile and scene change in events.json.

    python3 scripts/demo-video/soundtrack.py <work-dir> <start-seconds> <length-seconds>

Writes <work-dir>/soundtrack.wav (48 kHz stereo). Needs numpy and scipy. If narrate.py has
made <work-dir>/narration.wav, it is mixed in, and the music and effects step back for it.
Everything is generated here except the keys, which are the app's own recorded keyboards
(public/sounds/typing, CC0; see SOURCE.txt there).
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, sosfilt, sosfiltfilt

SR = 48000
rng = np.random.default_rng(7)

work, start, length = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
N = int(length * SR)


def t_(dur):
    return np.arange(int(dur * SR)) / SR


def lp(x, hz, order=2):
    return sosfilt(butter(order, hz, "low", fs=SR, output="sos"), x)


def hp(x, hz, order=2):
    return sosfilt(butter(order, hz, "high", fs=SR, output="sos"), x)


def bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], "band", fs=SR, output="sos"), x)


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def add(buf, sig, at, gain=1.0, pan=0.0):
    """Mix a mono or stereo signal into buf at time `at` (seconds)."""
    i = int(at * SR)
    if i >= len(buf) or i + len(sig) <= 0:
        return
    if sig.ndim == 1:
        left, right = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        sig = np.stack([sig * left * 1.414, sig * right * 1.414], axis=1)
    j = min(len(buf), i + len(sig))
    s0 = max(0, -i)
    buf[max(i, 0):j] += sig[s0 : s0 + j - max(i, 0)] * gain


# ---------------------------------------------------------------- music
BPM = 92
beat = 60 / BPM
bar = 4 * beat
# Cmaj9 - Am9 - Fmaj9 - G6/9 : warm and unhurried.
chords = [
    (48, [60, 64, 67, 71, 74]),
    (45, [57, 60, 64, 67, 71]),
    (41, [57, 60, 64, 65, 69]),
    (43, [59, 62, 64, 67, 69]),
]
music = np.zeros((N, 2))


def pad_note(freq, dur):
    t = t_(dur)
    sig = np.zeros((len(t), 2))
    for ch, detune in ((0, -0.12), (1, 0.12)):
        f = freq * 2 ** (detune / 12)
        wave_ = sum(np.sin(2 * np.pi * f * k * t + rng.uniform(0, 6.28)) / k**1.3 for k in range(1, 7))
        sig[:, ch] = wave_
    env = np.minimum(1, t / 1.2) * np.minimum(1, (dur - t) / 1.4).clip(0)
    sig *= env[:, None]
    for ch in range(2):
        sig[:, ch] = lp(sig[:, ch], 1400)
    return sig


def pluck(freq, dur=1.4):
    t = t_(dur)
    sig = (np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(2 * np.pi * 2 * freq * t) * np.exp(-t * 9)
           + 0.12 * np.sin(2 * np.pi * 3 * freq * t) * np.exp(-t * 14))
    return sig * np.exp(-t * 3.2) * np.minimum(1, t / 0.004)


def bass(freq, dur):
    t = t_(dur)
    sig = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(2 * np.pi * 2 * freq * t)
    return lp(sig * np.minimum(1, t / 0.02) * np.exp(-t * 1.6), 400)


def kick():
    t = t_(0.35)
    f = 48 + 70 * np.exp(-t * 28)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)


def shaker():
    t = t_(0.06)
    return hp(rng.standard_normal(len(t)), 6000) * np.exp(-t * 70)


intro, outro = 3.6, length - 5.0  # the title and closing cards
step = 0
t = 0.0
while t < length:
    root, notes = chords[step % 4]
    dur = 2 * bar
    for n in notes[:4]:
        add(music, pad_note(midi(n), dur + 1.4), t, 0.055)
    for b in range(8):
        bt = t + b * beat
        add(music, bass(midi(root), beat * 1.9), bt, 0.13 if b % 2 == 0 else 0.0)
        if intro <= bt < outro:
            add(music, kick(), bt, 0.15 if b % 2 == 0 else 0.0)
            add(music, shaker(), bt + beat / 2, 0.05, pan=0.3)
            add(music, shaker(), bt + beat * 0.75, 0.025, pan=-0.3)
        # Arpeggio in eighths, rising then falling.
        pattern = [0, 2, 4, 3, 1, 3, 4, 2]
        for e in range(2):
            n = notes[pattern[(b * 2 + e) % 8]] + 12
            if intro - 1 <= bt < length - 1.5:
                add(music, pluck(midi(n)), bt + e * beat / 2, 0.06, pan=(-0.35 if e else 0.35))
    t += dur
    step += 1

# Short echo on the music for space.
d = int(beat * 0.75 * SR)
echo = np.zeros_like(music)
echo[d:] = music[:-d] * 0.22
music += np.stack([lp(echo[:, 1], 3000), lp(echo[:, 0], 3000)], axis=1)

fade = np.ones(N)
fade[: int(1.2 * SR)] = np.linspace(0, 1, int(1.2 * SR))
fade[-int(3.5 * SR):] = np.linspace(1, 0, int(3.5 * SR)) ** 1.5
music *= fade[:, None]

# ---------------------------------------------------------------- effects
fx = np.zeros((N, 2))


def recorded_keys(name):
    """One of the app's recorded keyboards: its letter keys, and the others by name."""
    def read(file):
        with wave.open(str(file), "rb") as w:
            x = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels()).mean(axis=1) / 32768
            rate = w.getframerate()
        at = np.arange(int(len(x) * SR / rate)) * rate / SR
        return np.interp(at, np.arange(len(x)), x)
    folder = Path(__file__).parents[2] / "public/sounds/typing" / name
    sounds = {f.stem: read(f) for f in folder.glob("*.wav")}
    loudest = max(np.abs(x).max() for x in sounds.values())
    return {k: x / loudest for k, x in sounds.items()}


keyboards = {}


def key_sound(e):
    name = e.get("keyboard", "leopold")
    if name not in keyboards:
        keyboards[name] = recorded_keys(name)
    special = {" ": "space", "\n": "enter"}.get(e.get("ch"))
    return keyboards[name][special or f"key-{rng.integers(1, 13)}"]


def mouse_click(soft=False):
    t = t_(0.07)
    down = bp(rng.standard_normal(len(t)), 1200, 4200) * np.exp(-t * 400)
    up = np.zeros_like(down)
    k = int(0.055 * SR)
    up[k:] = down[: len(down) - k] * 0.55
    return (down + up) * (0.6 if soft else 1.0)


def chime(notes=(88, 95), gap=0.09):
    out = np.zeros(int(1.6 * SR))
    for i, n in enumerate(notes):
        t = t_(1.6 - i * gap)
        f = midi(n)
        s = (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * 2.76 * f * t) * np.exp(-t * 6)) * np.exp(-t * 3.5)
        out[int(i * gap * SR):] += s[: len(out) - int(i * gap * SR)]
    return out * np.minimum(1, t_(1.6) / 0.003)


def bonk():
    out = np.zeros(int(0.6 * SR))
    for i, n in enumerate((62, 57)):
        t = t_(0.6 - i * 0.12)
        s = np.sin(2 * np.pi * midi(n) * t) * np.exp(-t * 9) + 0.2 * np.sin(2 * np.pi * midi(n) * 2 * t) * np.exp(-t * 14)
        out[int(i * 0.12 * SR):] += s[: len(out) - int(i * 0.12 * SR)]
    return out


def whoosh(rising=True):
    dur = 0.9
    t = t_(dur)
    noise = rng.standard_normal(len(t))
    out = np.zeros(len(t))
    # Sweep a band through the noise in short blocks.
    block = 1024
    for i in range(0, len(t), block):
        x = i / len(t)
        c = 300 * (12 ** (x if rising else 1 - x))
        seg = noise[max(0, i - 2048): i + block]
        out[i: i + block] = bp(seg, c * 0.7, min(c * 1.5, 18000))[-len(out[i: i + block]):]
    env = np.sin(np.pi * t / dur) ** 2
    return out * env


def pop():
    t = t_(0.12)
    f = 900 + 600 * np.exp(-t * 40)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 35)


events = json.load(open(f"{work}/events.json"))
last = {}
for e in events:
    at = e["t"] - start
    if at < -1 or at > length:
        continue
    kind = e["type"]
    if kind in ("success", "error"):
        if at - last.get(kind, -9) < 0.8:
            continue  # one sound per compile
        last[kind] = at
    if kind == "key":
        # The scene about sounds names its keyboard, and is there to be heard.
        gain = 0.5 if "keyboard" in e else 0.16
        add(fx, key_sound(e), at, gain * rng.uniform(0.8, 1.0), pan=rng.uniform(-0.15, 0.15))
    elif kind == "click":
        add(fx, mouse_click(e.get("soft")), at, 0.22)
    elif kind == "success":
        add(fx, chime(), at, 0.09, pan=0.1)
    elif kind == "error":
        add(fx, bonk(), at, 0.16)
    elif kind == "whoosh":
        add(fx, whoosh(not e.get("out")), at - 0.15, 0.10)
    elif kind == "caption":
        add(fx, pop(), at + 0.25, 0.05)

def rms(x):
    return float(np.sqrt(np.mean(x**2)) + 1e-12)


# Quieter music while a keyboard is being shown.
heard = [e["t"] - start for e in events if "keyboard" in e]
if heard:
    at = np.arange(N) / SR
    duck = np.clip(np.minimum(at - min(heard) + 1, max(heard) + 1.2 - at), 0, 1)
    music *= (1 - 0.65 * duck)[:, None]

# Music sits under the effects: about -22 dBFS RMS before the final limiter.
music *= 10 ** (-22 / 20) / rms(music)
fx *= 10 ** (-22 / 20) / 0.05  # effect gains above are tuned relative to this
print(f"music rms {20*np.log10(rms(music)):.1f} dB, effects peak {20*np.log10(np.abs(fx).max()):.1f} dB")
voice = None
if Path(f"{work}/narration.wav").exists():
    with wave.open(f"{work}/narration.wav", "rb") as w:
        voice = np.frombuffer(w.readframes(w.getnframes()), "<i2") / 32768
    first = int(start * SR)
    voice = np.pad(voice[first: first + N], (0, max(0, N - len(voice[first: first + N]))))
    said = np.abs(voice) > 0.01
    voice = voice * 10 ** (-17 / 20) / rms(voice[said])
    # 1 while a line is spoken, with soft edges.
    talk = np.convolve(said[::480], np.ones(50), "same") > 0
    talk = sosfiltfilt(butter(1, 1.5, "low", fs=SR / 480, output="sos"), talk.astype(float))
    talk = np.interp(np.arange(N), np.arange(len(talk)) * 480, talk.clip(0, 1))[:, None]
    music *= 1 - 0.55 * talk
    fx *= 1 - 0.4 * talk
mix = music + fx
mix = np.tanh(mix * 1.1) / 1.1  # gentle limiting
mix /= max(1e-9, np.abs(mix).max()) / 0.89
if voice is not None:
    # As loud as people expect of speech online (about -16 LUFS), with its peaks held down.
    mix = (mix * 10 ** (-5 / 20) + voice[:, None]) * 1.2
    peak = maximum_filter1d(np.abs(mix).max(axis=1), int(0.012 * SR))
    mix *= uniform_filter1d(np.minimum(1, 0.85 / np.maximum(peak, 1e-9)), int(0.012 * SR))[:, None]
pcm = (mix * 32767).astype("<i2")
with wave.open(f"{work}/soundtrack.wav", "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print("soundtrack", f"{work}/soundtrack.wav", f"{length:.1f}s")
