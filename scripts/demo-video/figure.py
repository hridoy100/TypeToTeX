# Draws figures/spectrum.png for the demo project: refractive index of crown glass by colour.
import sys
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection

out = sys.argv[1]
wl = np.linspace(400, 700, 300)
n = 1.5046 + 4200 / wl**2  # Cauchy's equation for BK7-like glass

def colour(w):
    # Rough visible-spectrum colour for a wavelength in nm.
    stops = [(400, (0.45, 0.0, 0.75)), (440, (0.1, 0.2, 1.0)), (490, (0.0, 0.8, 0.9)), (530, (0.1, 0.85, 0.2)),
             (580, (1.0, 0.9, 0.0)), (620, (1.0, 0.45, 0.0)), (700, (0.85, 0.0, 0.0))]
    for (a, ca), (b, cb) in zip(stops, stops[1:]):
        if a <= w <= b:
            t = (w - a) / (b - a)
            return tuple(ca[i] + t * (cb[i] - ca[i]) for i in range(3))
    return stops[-1][1]

fig, ax = plt.subplots(figsize=(6, 2.6), dpi=200)
pts = np.array([wl, n]).T.reshape(-1, 1, 2)
segs = np.concatenate([pts[:-1], pts[1:]], axis=1)
ax.add_collection(LineCollection(segs, colors=[colour(w) for w in wl[:-1]], linewidths=4))
for w, label in [(450, "blue"), (530, "green"), (650, "red")]:
    ax.plot(w, 1.5046 + 4200 / w**2, "o", color=colour(w), markersize=7, markeredgecolor="black", markeredgewidth=0.6)
    ax.annotate(label, (w, 1.5046 + 4200 / w**2), textcoords="offset points", xytext=(6, 6), fontsize=9)
ax.set_xlim(400, 700)
ax.set_ylim(n.min() - 0.002, n.max() + 0.003)
ax.set_xlabel("Wavelength (nm)")
ax.set_ylabel("Refractive index $n$")
for s in ("top", "right"):
    ax.spines[s].set_visible(False)
fig.tight_layout()
fig.savefig(out)
