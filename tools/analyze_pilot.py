"""
Analyze tabletop pilot CSVs from pilot_timer.html.

For each participant: median RT and mean log RT per condition (correct trials only),
the background cost C - B in ms and as a ratio, and accuracy. Then the pooled
background cost in log units with a bootstrap 95% interval over trials within person.
Decision rule (see 04_RESEARCH_AND_EVALUATION.md, section 3): compares the pooled
log cost with 0.10 (about 10%) and 0.05 (about 5%).

Usage: python3 analyze_pilot.py sable_pilot_*.csv
Needs: pip install pandas numpy
"""
import sys
import numpy as np, pandas as pd
rng = np.random.default_rng(1)
d = pd.concat([pd.read_csv(p) for p in sys.argv[1:]], ignore_index=True)
acc = d.groupby(["participant", "condition"])["correct"].mean().unstack()
d = d[d.correct == 1].copy(); d["logrt"] = np.log(d.rt_ms)
print("Accuracy by person and condition:\n", acc.round(3), "\n")
print("Median RT (ms):\n", d.groupby(["participant", "condition"]).rt_ms.median().unstack().round(0), "\n")
m = d.groupby(["participant", "condition"]).logrt.mean().unstack()
if {"C", "B"}.issubset(m.columns):
    cost = m["C"] - m["B"]
    print("Per-person background cost, log units (C - B):\n", cost.round(3), "\n")
    boots = []
    for _ in range(2000):
        vals = []
        for pid, g in d.groupby("participant"):
            c = g[g.condition == "C"].logrt.values; b = g[g.condition == "B"].logrt.values
            if len(c) and len(b):
                vals.append(rng.choice(c, len(c)).mean() - rng.choice(b, len(b)).mean())
        boots.append(np.mean(vals))
    lo, hi = np.percentile(boots, [2.5, 97.5]); pooled = cost.mean()
    print(f"Pooled cost {pooled:.3f} log units (about {100*(np.exp(pooled)-1):.1f}% slower on clutter); 95% CI {lo:.3f} to {hi:.3f}")
    print(f"People with a positive cost: {(cost > 0).sum()} of {len(cost)}")
    if pooled >= 0.10 and (cost > 0).mean() >= 0.75: print("GO: cost is large enough for the planned n (see section 3).")
    elif pooled >= 0.05: print("RAISE CLUTTER and re-pilot: cost is real-looking but too small for n = 24 to 36.")
    else: print("STOP AND RETHINK: the board barely helps sighted searchers on this setup.")
    if {"C", "B", "V"}.issubset(m.columns):
        R = (m["C"] - m["V"]).mean() / (m["C"] - m["B"]).mean()
        print(f"Recovered share R = (C - V)/(C - B) = {R:.2f} (pilot only, not a test)")
