"""Runs every test reported in the tutorial and writes results.json."""
import json
from multiprocessing import Pool

import mujoco
import numpy as np

from sim import Design, Glider, launch, summarize

FINAL = dict(n_folds=7, fold_w=0.020, fin_w=0.070, tip_w=0.0, tab_left=10, tab_right=0,
             fin_slant=10, clip_y=0.0, clip_x=0.0)


def traj(rec, every=0.04):
    out, nxt = [], 0.0
    for r in rec:
        if r["t"] + 1e-9 >= nxt:
            R = np.zeros(9)
            mujoco.mju_quat2Mat(R, r["quat"])
            out.append([round(r["t"], 3), *[round(float(v), 3) for v in r["pos"]],
                        *[round(float(v), 3) for v in R],  # body->world rotation (row major)
                        round(r["roll"], 1), round(r["pitch"], 1), round(r["speed"], 2)])
            nxt += every
    return out


def pitch_rotation(rec):
    t = np.array([r["t"] for r in rec])
    wy = np.array([r["omega"][1] for r in rec])
    return float(np.degrees(np.cumsum(-wy * np.gradient(t))).max())


def stats(rec):
    s = summarize(rec)
    return {k: (None if not np.isfinite(v) else round(float(v), 3)) for k, v in s.items()}


def job(spec):
    kind, args = spec
    if kind == "flight":
        overrides, launch_kw = args
        _, rec = launch(Design(**{**FINAL, **overrides}), **launch_kw)
        return dict(stats=stats(rec), traj=traj(rec), pitch_rot=pitch_rotation(rec),
                    max_z=float(max(r["pos"][2] for r in rec)))
    if kind == "mc":
        seed = args
        rng = np.random.default_rng(seed)
        kw = dict(speed=float(rng.uniform(2, 7)), pitch=float(rng.uniform(-25, 25)),
                  roll=float(rng.uniform(-30, 30)), omega=tuple(rng.normal(0, 2, 3)),
                  height=10, t_max=12)
        _, rec = launch(Design(**FINAL), **kw)
        roll = [(round(r["t"], 2), round(r["roll"], 1)) for r in rec[::10]]
        return dict(launch={k: (round(v, 2) if isinstance(v, float) else None) for k, v in kw.items()},
                    roll=roll, stats=stats(rec))


if __name__ == "__main__":
    g = Glider(Design(**FINAL))
    d = Design(**FINAL)
    design = dict(params=FINAL, mass_g=round(g.mass * 1000, 2), chord_mm=round(d.chord * 1000),
                  flat_span_mm=round(d.flat_span * 1000), fin_mm=round(d.fin_w * 1000),
                  cg_from_le_mm=round(-g.cg_body[0] * 1000, 1),
                  cg_pct_chord=round(-g.cg_body[0] / d.chord * 100, 1),
                  cg_from_left_tip_mm=round(-g.cg_body[1] * 1000, 1),
                  cg_above_wing_mm=round(g.cg_body[2] * 1000, 1),
                  inertia=[float(x) for x in g.model.body_inertia[g.bid]])

    flights = {
        "hand": ({}, dict(speed=4.0, pitch=0, height=1.8, t_max=12)),
        "loop": ({}, dict(speed=7.5, pitch=25, height=1.8, t_max=12)),
        "spiral": ({}, dict(speed=3.5, pitch=0, height=10, t_max=20)),
        "abl_noclip": ({"use_clip": False}, dict(speed=3.5, height=10, t_max=12)),
        "abl_notab": ({"tab_left": 0}, dict(speed=3.5, height=10, t_max=12)),
        "abl_nofin": ({"fin_w": 0}, dict(speed=3.5, height=10, t_max=12)),
        "abl_noslant": ({"fin_slant": 0}, dict(speed=3.5, height=10, t_max=12)),
    }
    tab_vals = [0, 2.5, 5, 7.5, 10, 12.5, 15, 17.5, 20]
    slant_vals = [-10, -5, 0, 5, 10, 15, 20]
    specs = [("flight", v) for v in flights.values()]
    specs += [("flight", ({"tab_left": t}, dict(speed=3.5, height=10, t_max=12))) for t in tab_vals]
    specs += [("flight", ({"fin_slant": s}, dict(speed=3.5, height=10, t_max=12))) for s in slant_vals]
    specs += [("mc", s) for s in range(24)]
    with Pool() as p:
        res = p.map(job, specs)
    i = 0
    out = dict(design=design, flights={}, tab_sweep=[], slant_sweep=[], mc=[])
    for k in flights:
        out["flights"][k] = res[i]; i += 1
    for t in tab_vals:
        out["tab_sweep"].append(dict(tab_left=t, **res[i]["stats"])); i += 1
    for s in slant_vals:
        out["slant_sweep"].append(dict(fin_slant=s, **res[i]["stats"])); i += 1
    out["mc"] = res[i:]
    json.dump(out, open("results.json", "w"), separators=(",", ":"))
    print(json.dumps(design, indent=1))
    for k, v in out["flights"].items():
        print(k, v["stats"], "pitch_rot", round(v["pitch_rot"]), "max_z", round(v["max_z"], 2))
    for r in out["tab_sweep"] + out["slant_sweep"]:
        print({k: r[k] for k in r if k in ("tab_left", "fin_slant", "radius", "sink", "roll", "glide", "roll_std", "alpha")})
    fr = [m["stats"]["roll"] for m in out["mc"]]
    print("MC final roll", np.round(np.percentile(fr, [0, 50, 100]), 1))
