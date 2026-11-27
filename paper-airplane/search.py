"""Grid search over the lopsided design space; ranks steady, low-sink spirals."""
import itertools, json, sys
from multiprocessing import Pool
from sim import Design, launch, summarize

def run(params):
    fin_w, tip_w, tl, tr, slant, clip_y = params
    d = Design(n_folds=7, fin_w=fin_w/1000, tip_w=tip_w/1000, tab_left=tl, tab_right=tr,
               fin_slant=slant, clip_y=clip_y)
    _, rec = launch(d, speed=3.0, height=10, t_max=12)
    s = summarize(rec)
    return dict(fin_w=fin_w, tip_w=tip_w, tl=tl, tr=tr, slant=slant, clip_y=clip_y,
                **{k: float(v) for k, v in s.items()})

if __name__ == "__main__":
    grid = list(itertools.product([40, 55, 70], [0, 30, 45, 60], [0, 5, 10, 15, 20],
                                  [0, 5, 10, 15, 20], [0, 10], [0.0]))
    with Pool() as p:
        res = p.map(run, grid, chunksize=4)
    json.dump(res, open(sys.argv[1] if len(sys.argv) > 1 else "search_results.json", "w"), indent=1)
