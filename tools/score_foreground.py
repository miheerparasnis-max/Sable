"""
Score how well Sable preserves foreground objects in one frozen frame.

Inputs (all PNG, same size; take them with the app's Freeze button):
  original.png  screenshot with Sable OFF
  sable.png     screenshot of the same frozen frame with Sable ON
  labels.png    a copy of original.png where every foreground object is painted
                solid magenta (#FF00FF) in any paint program. Paint the whole
                object, including its edge pixels. Paint nothing else magenta.

What it computes
  darkened pixel   = luminance(sable) < RATIO * luminance(original)   (default RATIO 0.6)
  FG darkened %    = darkened foreground pixels / foreground pixels     (lower is better)
  BG darkened %    = darkened background pixels / background pixels     (higher is better)
  edge-band FG %   = the same as FG darkened, but only for foreground pixels within
                     BAND px of the object's outline (where errors happen)
  per-object worst = FG darkened % for each separate painted object

Usage:  python3 score_foreground.py original.png sable.png labels.png [--ratio 0.6] [--band 6]
Needs:  pip install numpy pillow scipy
"""
import sys, argparse, json
import numpy as np
from PIL import Image
from scipy import ndimage

def lum(a):
    a = a[..., :3].astype(float)
    return 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]

def main():
    p = argparse.ArgumentParser()
    p.add_argument("original"); p.add_argument("sable"); p.add_argument("labels")
    p.add_argument("--ratio", type=float, default=0.6)
    p.add_argument("--band", type=int, default=6)
    a = p.parse_args()
    o = np.array(Image.open(a.original).convert("RGB")); s = np.array(Image.open(a.sable).convert("RGB"))
    l = np.array(Image.open(a.labels).convert("RGB")).astype(int)
    if not (o.shape == s.shape == l.shape):
        sys.exit(f"Images differ in size: {o.shape} {s.shape} {l.shape}. Take all three from the same frozen frame.")
    fg = (np.abs(l[..., 0] - 255) < 40) & (l[..., 1] < 60) & (np.abs(l[..., 2] - 255) < 40)
    if fg.sum() == 0:
        sys.exit("No magenta (#FF00FF) pixels found in labels.png.")
    dark = lum(s) < a.ratio * np.maximum(lum(o), 1.0)
    bg = ~fg
    inner = ndimage.binary_erosion(fg, iterations=a.band)
    band = fg & ~inner
    objs, n = ndimage.label(fg)
    per = []
    for k in range(1, n + 1):
        m = objs == k
        if m.sum() < 30: continue
        per.append(dict(object=k, pixels=int(m.sum()), fg_darkened_pct=round(100 * float((dark & m).sum()) / m.sum(), 2)))
    out = dict(
        fg_pixels=int(fg.sum()), bg_pixels=int(bg.sum()),
        fg_darkened_pct=round(100 * float((dark & fg).sum()) / fg.sum(), 3),
        bg_darkened_pct=round(100 * float((dark & bg).sum()) / bg.sum(), 3),
        edge_band_fg_darkened_pct=round(100 * float((dark & band).sum()) / max(1, band.sum()), 3),
        worst_object_fg_darkened_pct=max([q["fg_darkened_pct"] for q in per], default=None),
        objects=per, ratio=a.ratio, band_px=a.band)
    print(json.dumps(out, indent=1))

if __name__ == "__main__":
    main()
