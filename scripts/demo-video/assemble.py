"""Puts the recorded scenes together, with captions' sounds and music:

    python3 scripts/demo-video/assemble.py <work-dir> <out.mp4> [--draft] [--silent]

Needs ffmpeg, numpy and scipy, and for the narration what narrate.py says (--silent leaves the
narration out). Beside the video it writes a -small one that stays under
GitHub's 10 MB for videos.
"""
import json
import subprocess
import sys
from pathlib import Path

ORDER = ["title", "basics", "live", "models", "fix", "chat", "writing", "suggest", "table", "formula",
         "describe", "share", "conflict", "looks", "layouts", "end"]
FADE = 0.3
MAX_BYTES = 9.6e6

work, out = Path(sys.argv[1]), sys.argv[2]
folder = work / ("draft" if "--draft" in sys.argv else "scenes")

events, starts, at = [], [], 0.0
lengths = []
for name in ORDER:
    scene = json.loads((folder / f"{name}.json").read_text())
    starts.append(at)
    lengths.append(scene["length"])
    if name in ("basics", "live", "models", "share", "looks", "end"):
        events.append({"t": at + FADE / 2, "type": "whoosh"})
    events += [{**e, "t": e["t"] + at} for e in scene["events"]]
    at += scene["length"] - FADE
total = at + FADE
events.sort(key=lambda e: e["t"])
(work / "events.json").write_text(json.dumps(events))
(work / "starts.json").write_text(json.dumps({"starts": dict(zip(ORDER, starts)), "length": total}))
(work / "narration.wav").unlink(missing_ok=True)
if "--silent" not in sys.argv:
    subprocess.run([sys.executable, Path(__file__).with_name("narrate.py"), work], check=True)
subprocess.run([sys.executable, Path(__file__).with_name("soundtrack.py"), work, "0", f"{total:.3f}"], check=True)

chain, last = [], "0:v"
for i in range(1, len(ORDER)):
    chain.append(f"[{last}][{i}:v]xfade=transition=fade:duration={FADE}:offset={starts[i]:.3f}[v{i}]")
    last = f"v{i}"
inputs = [a for name in ORDER for a in ("-i", str(folder / f"{name}.mp4"))]
subprocess.run(["ffmpeg", "-v", "error", "-y", *inputs, "-i", str(work / "soundtrack.wav"),
                "-filter_complex", ";".join(chain), "-map", f"[{last}]", "-map", f"{len(ORDER)}:a",
                "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out], check=True)
small = str(Path(out).with_stem(Path(out).stem + "-small"))
rate = int((MAX_BYTES * 8 - 112_000 * total) / total)
for part in (["-pass", "1", "-an", "-f", "null", "-"], ["-pass", "2", "-c:a", "aac", "-b:a", "112k", "-movflags", "+faststart", small]):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", out, "-c:v", "libx264", "-preset", "medium", "-b:v", str(rate),
                    "-pix_fmt", "yuv420p", "-passlogfile", str(work / "pass"), *part], check=True)
for name, start in zip(ORDER, starts):
    print(f"{int(start // 60)}:{start % 60:04.1f}  {name}")
for file in (out, small):
    print(f"{file}: {total:.1f} s, {Path(file).stat().st_size / 1e6:.1f} MB")
