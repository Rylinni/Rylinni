"""Draws the full-size printable folding template (US Letter, landscape) as PDF + PNG preview.

Coordinates are inches with the origin at the sheet's top-left corner, y pointing down.
The printed side becomes the TOP of the wing: the leading edge is rolled UNDER
(mountain folds seen from this side); the fin and the half-flap fold UP (valley folds).
"""
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle

W, H = 11.0, 8.5
ROLL_BAND, N_ROLLS = 5.5, 7
FIN = 2.75
WING = W - FIN                 # 8.25
TAB_D, TAB_L = 0.625, WING / 2  # 5/8 in deep, 4 1/8 in long
CG_X, CG_Y = 4.625, ROLL_BAND + 11 / 16
ORANGE, INK, GREY, FILL = "#d9531e", "#1b2621", "#56645c", "#fbe3d6"
VALLEY = (0, (6, 4))            # dashed
MOUNTAIN = (0, (8, 3, 1.5, 3))  # dash-dot

fig = plt.figure(figsize=(W, H))
ax = fig.add_axes([0, 0, 1, 1])
ax.set_xlim(0, W)
ax.set_ylim(H, 0)
ax.axis("off")
T = dict(color=INK, family="DejaVu Sans")


def line(x0, y0, x1, y1, style, lw=1.6, color=ORANGE):
    ax.plot([x0, x1], [y0, y1], color=color, lw=lw, linestyle=style, solid_capstyle="butt")


# ---- spine band: 7 rolls, mountain folds -------------------------------------
step = ROLL_BAND / N_ROLLS
# no background fill: printers leave an unprinted ~1/4 in border, and a fill makes it show as a frame
for k in range(1, N_ROLLS + 1):
    y = k * step
    line(0.3, y, W - 0.3, y, MOUNTAIN)
    ax.text(0.42, y - 0.07, f"roll {k}", fontsize=8, color=ORANGE, va="bottom")
ax.text(WING - 0.12, ROLL_BAND - 0.07, "5½ in from top edge", fontsize=7.5, color=GREY, ha="right", va="bottom")
ax.text(WING / 2, 0.42, "FRONT EDGE  ·  step 2: roll this edge UNDER, 7 times, one line at a time",
        ha="center", fontsize=11, weight="bold", **T)
ax.text(WING / 2, 0.62, "all 7 rolls end exactly on the line marked “roll 7” (5½ in from this edge)",
        ha="center", fontsize=8.5, color=GREY)

# ---- fin fold: valley, full height --------------------------------------------
line(WING, 0.3, WING, H - 0.3, VALLEY, lw=1.8)
ax.text(WING + FIN / 2, ROLL_BAND + 1.05, "FIN", ha="center", fontsize=22, weight="bold", **T)
ax.text(WING + FIN / 2, ROLL_BAND + 1.45, "step 3: fold UP 90°\nalong the dashed line",
        ha="center", va="top", fontsize=8.5, color=GREY, linespacing=1.3)
ax.text(WING + 0.1, 0.95, "2¾ in from\nright edge", fontsize=7.5, color=GREY, va="top", linespacing=1.2)
ax.text(WING + FIN / 2, ROLL_BAND + 2.15, "step 4: swing its back\nedge out ½ in (10°)",
        ha="center", va="top", fontsize=8.5, color=GREY, linespacing=1.3)

# ---- half-flap: valley, left half of the trailing edge ------------------------
ax.add_patch(Rectangle((0.3, H - TAB_D), TAB_L - 0.3, TAB_D - 0.3, color=FILL, lw=0, zorder=0))
line(0.3, H - TAB_D, TAB_L, H - TAB_D, VALLEY, lw=1.8)
line(TAB_L, H - TAB_D, TAB_L, H - 0.3, (0, (2, 2)), lw=1, color=GREY)
ax.text(TAB_L / 2 + 0.15, H - TAB_D + 0.17, "step 5: half-flap, bend UP about 10° (gentle)",
        ha="center", va="center", fontsize=8.5, **T)
ax.text(TAB_L + 0.12, H - TAB_D + 0.17, "← flap stops 4⅛ in from left edge; ⅝ in up from bottom edge",
        va="center", fontsize=8, color=GREY)

# ---- wing label, clip, balance ------------------------------------------------
ax.text(5.45, ROLL_BAND + 1.3, "WING  ·  this side up", ha="center", fontsize=16,
        weight="bold", **T)
ax.annotate("step 6: paper clip on the far-left corner, over the rolled spine", xy=(0.55, ROLL_BAND + 0.3),
            xytext=(0.8, ROLL_BAND + 0.62), fontsize=8.5, color=INK, va="center",
            arrowprops=dict(arrowstyle="->", color=ORANGE, lw=1.4))
ax.add_patch(Rectangle((0.3, ROLL_BAND + 0.06), 0.22, 0.7, fill=False, ec=GREY, lw=1.2,
                       linestyle=(0, (2, 2))))
r = 0.12
ax.plot([CG_X - 0.22, CG_X + 0.22], [CG_Y, CG_Y], color=ORANGE, lw=1.2)
ax.plot([CG_X, CG_X], [CG_Y - 0.22, CG_Y + 0.22], color=ORANGE, lw=1.2)
ax.add_patch(plt.Circle((CG_X, CG_Y), r, fill=False, ec=ORANGE, lw=1.4))
ax.text(CG_X + 0.3, CG_Y + 0.05, "step 7: balance point (should sit level on a fingertip)",
        va="center", fontsize=8.5, **T)

# ---- legend, title, scale check -----------------------------------------------
lx, ly = 0.45, 7.25
ax.text(lx, ly - 0.3, "THE CROOKED FLAG", fontsize=12, weight="bold", **T)
ax.plot([lx, lx + 0.55], [ly, ly], color=ORANGE, lw=1.6, linestyle=MOUNTAIN)
ax.text(lx + 0.65, ly + 0.03, "mountain fold: crease away from you (paper goes under)", fontsize=8,
        va="center", color=INK)
ax.plot([lx, lx + 0.55], [ly + 0.25, ly + 0.25], color=ORANGE, lw=1.6, linestyle=VALLEY)
ax.text(lx + 0.65, ly + 0.28, "valley fold: crease toward you (paper comes up)", fontsize=8,
        va="center", color=INK)

sx, sy = 6.15, 6.85
ax.add_patch(Rectangle((sx, sy), 1, 1, fill=False, ec=INK, lw=1))
ax.text(sx + 0.5, sy + 0.5, "1 in", ha="center", va="center", fontsize=9, **T)
ax.text(sx + 1.12, sy + 0.32, "Print at 100%\n(Actual size),\nlandscape.\nSquare = 1 in.", va="center", fontsize=7.5, color=GREY, linespacing=1.3)

for ext in ("pdf", "png"):
    fig.savefig(f"tutorial/crooked-flag-template.{ext}", dpi=150 if ext == "png" else None)
print("ok")
