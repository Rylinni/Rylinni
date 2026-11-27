"""
Flight simulator for a lopsided paper glider.

Rigid-body dynamics: MuJoCo (mass, inertia tensor and 6-DOF integration are
computed by the engine from the actual paper geometry, layer count by layer
count, plus the paper clip).

Aerodynamics: a blade-element / strip model applied every physics step through
MuJoCo's xfrc_applied:
  * every flat panel (wing, fin, winglet) is cut into spanwise strips
  * angle of attack is sampled at the 3/4-chord point (Pistolesi), so
    rotation produces damping naturally
  * flat-plate normal force  Cn = CLa*sin(a)*cos(a) + Cd90*sin^2(a)
    with CLa from Helmbold's low-aspect-ratio formula
  * centre of pressure slides from 1/4 chord (a=0) to 1/2 chord (a=90 deg)
  * trailing-edge tabs via thin-airfoil flap theory (lift + pitching moment)
  * skin friction on both faces

Body axes: x forward, y left, z up. Units: SI.
"""
import math
from dataclasses import dataclass, field, replace

import mujoco
import numpy as np

RHO = 1.20          # air density kg/m^3
G = 9.81
PAPER = 0.075       # kg/m^2  (20 lb / 75 gsm copy paper)
T_SHEET = 1.0e-4    # m, one layer
CD90 = 1.28         # flat plate broadside
CF = 0.015          # friction coefficient per face (low Re)


def helmbold(ar):
    return 2 * math.pi * ar / (2 + math.sqrt(ar * ar + 4))


@dataclass
class Design:
    # sheet: US letter, held landscape. span along y, chord along x
    sheet_span: float = 0.279
    sheet_chord: float = 0.216
    n_folds: int = 5            # leading edge rolled over n times
    fold_w: float = 0.020       # width of each roll
    fin_w: float = 0.070        # RIGHT end folded UP into a fin
    fin_angle: float = 90.0     # deg above the wing plane (90 = straight up)
    tip_w: float = 0.0          # LEFT tip folded DOWN (droop), 0 = none
    tip_angle: float = 90.0
    tab_chord: float = 0.015    # trailing-edge tab depth
    tab_left: float = 0.0       # deg, + = bent UP (reflex) on the left half
    tab_right: float = 0.0      # deg, + = bent UP on the right half
    tab_split: float = 0.5      # fraction of horizontal span that is "left half"
    clip_mass: float = 0.0005   # kg (standard #1 paper clip ~0.5 g)
    clip_x: float = 0.0         # m from leading edge (0 = on the leading edge)
    clip_y: float = 0.0         # m from the LEFT tip, along the leading edge
    use_clip: bool = True
    fin_slant: float = 0.0      # deg: fin trailing edge splayed outward (to the right)

    @property
    def chord(self):
        return self.sheet_chord - self.n_folds * self.fold_w

    @property
    def flat_span(self):
        return self.sheet_span - self.fin_w - self.tip_w


@dataclass
class Panel:
    origin: np.ndarray   # leading-edge, start-of-span corner (body frame)
    chat: np.ndarray     # unit, leading edge -> trailing edge
    shat: np.ndarray     # unit, along span
    nhat: np.ndarray     # unit normal ("lift side")
    chord: float
    span: float
    cla: float
    tabs: list = field(default_factory=list)  # [(s0, s1, deg_down)] fractions of span


def rot_about(axis, ang):
    axis = axis / np.linalg.norm(axis)
    K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + math.sin(ang) * K + (1 - math.cos(ang)) * K @ K


def build_panels(d: Design):
    """Return aero panels and mass elements in body frame (origin: left tip LE)."""
    c = d.chord
    X, Y, Z = np.eye(3)
    chat = -X
    panels, masses = [], []
    layers_le = d.n_folds + 1
    lew = d.fold_w if d.n_folds > 0 else 0.0

    # horizontal wing: y from 0 (left fold line) to -flat_span (right fold line)
    y_left = 0.0
    y_right = -d.flat_span
    ar_w = (d.flat_span + 0.5 * d.fin_w) / c  # fin acts partly as an end-plate
    tabs = []
    if d.tab_left:
        tabs.append((0.0, d.tab_split, -d.tab_left))
    if d.tab_right:
        tabs.append((d.tab_split, 1.0, -d.tab_right))
    wing = Panel(np.array([0, y_left, 0.0]), chat, -Y, Z, c, d.flat_span, helmbold(ar_w), tabs)
    panels.append(wing)

    def add_plate_mass(origin, chat_, shat_, chord, span, name):
        # leading-edge roll region (layers_le) + single sheet remainder
        n = np.cross(chat_, shat_)
        if lew > 0:
            masses.append(dict(name=name + "_le", center=origin + chat_ * lew / 2 + shat_ * span / 2,
                               axes=(chat_, shat_, n), size=(lew, span, T_SHEET * layers_le),
                               mass=PAPER * lew * span * layers_le))
        rest = chord - lew
        masses.append(dict(name=name, center=origin + chat_ * (lew + rest / 2) + shat_ * span / 2,
                           axes=(chat_, shat_, n), size=(rest, span, T_SHEET),
                           mass=PAPER * rest * span))

    add_plate_mass(wing.origin, chat, -Y, c, d.flat_span, "wing")

    # right fin: hinged at y_right, folded up by fin_angle
    if d.fin_w > 0:
        R = rot_about(X, -math.radians(d.fin_angle))  # rotates -Y towards +Z (up)
        s_fin = R @ (-Y)
        n_fin = R @ Z
        # optional toe: rotate fin about its hinge-normal so TE splays outward
        if d.fin_slant:
            Rt = rot_about(s_fin, math.radians(d.fin_slant))
            chat_f = Rt @ chat
            n_fin = Rt @ n_fin
        else:
            chat_f = chat
        fin = Panel(np.array([0, y_right, 0.0]), chat_f, s_fin, n_fin, c, d.fin_w,
                    helmbold(2 * d.fin_w / c))
        panels.append(fin)
        add_plate_mass(fin.origin, chat_f, s_fin, c, d.fin_w, "fin")

    # left tip: hinged at y_left, folded down
    if d.tip_w > 0:
        R = rot_about(X, -math.radians(d.tip_angle))  # rotates +Y towards -Z (down)
        s_tip = R @ Y
        n_tip = R @ Z
        tip = Panel(np.array([0, y_left, 0.0]), chat, s_tip, n_tip, c, d.tip_w,
                    helmbold(2 * d.tip_w / c))
        panels.append(tip)
        add_plate_mass(tip.origin, chat, s_tip, c, d.tip_w, "tip")

    if d.use_clip and d.clip_mass > 0:
        masses.append(dict(name="clip", center=np.array([-d.clip_x, -d.clip_y, 0.0]),
                           axes=(X, Y, Z), size=(0.030, 0.008, 0.001), mass=d.clip_mass))
    return panels, masses


def mass_props(masses):
    m = sum(e["mass"] for e in masses)
    cg = sum(e["mass"] * e["center"] for e in masses) / m
    return m, cg


def build_model(d: Design):
    panels, masses = build_panels(d)
    m, cg = mass_props(masses)
    geoms = []
    for e in masses:
        a, b, n = e["axes"]
        Rm = np.column_stack([a, b, n])
        q = np.zeros(4)
        mujoco.mju_mat2Quat(q, Rm.flatten())
        p = e["center"] - cg
        sx, sy, sz = e["size"]
        geoms.append(
            f'<geom name="{e["name"]}" type="box" size="{sx/2:.6f} {sy/2:.6f} {sz/2:.7f}" '
            f'pos="{p[0]:.6f} {p[1]:.6f} {p[2]:.6f}" quat="{q[0]:.6f} {q[1]:.6f} {q[2]:.6f} {q[3]:.6f}" '
            f'mass="{e["mass"]:.7f}"/>')
    xml = f"""
<mujoco model="lopsided_glider">
  <option timestep="0.0005" integrator="RK4" gravity="0 0 -{G}" density="0" viscosity="0">
    <flag contact="disable"/>
  </option>
  <worldbody>
    <body name="glider" pos="0 0 2">
      <freejoint/>
      {chr(10).join(geoms)}
    </body>
  </worldbody>
</mujoco>"""
    model = mujoco.MjModel.from_xml_string(xml)
    # shift panels into CG-centred body frame
    for p in panels:
        p.origin = p.origin - cg
    return model, panels, m, cg


TAU_CACHE = {}


def flap_coeffs(E):
    """thin-airfoil flap effectiveness tau and dCm_c/4 per radian (2-D)."""
    th = math.acos(2 * E - 1)
    tau = 1 - (th - math.sin(th)) / math.pi
    dcm = -0.5 * math.sin(th) * (1 - math.cos(th))
    return tau, dcm


class Glider:
    def __init__(self, d: Design, n_strips=8):
        self.d = d
        self.model, self.panels, self.mass, self.cg_body = build_model(d)
        self.data = mujoco.MjData(self.model)
        self.bid = self.model.body("glider").id
        # precompute strips: (panel, ds, s_center, tab_deg_down)
        self.strips = []
        for p in self.panels:
            for i in range(n_strips):
                s0, s1 = i / n_strips, (i + 1) / n_strips
                sm = (s0 + s1) / 2
                tab = 0.0
                for (a, b, deg) in p.tabs:
                    if a <= sm < b:
                        tab = deg
                self.strips.append((p, (s1 - s0) * p.span, sm * p.span, math.radians(tab)))
        E = d.tab_chord / d.chord
        self.tau, self.dcm = flap_coeffs(E)

    # ---- state helpers -------------------------------------------------
    def reset(self, pos, vel_world, euler_deg, omega_body=(0, 0, 0)):
        mujoco.mj_resetData(self.model, self.data)
        roll, pitch, yaw = [math.radians(a) for a in euler_deg]
        q = np.zeros(4)
        # ZYX euler -> quaternion
        cr, sr = math.cos(roll / 2), math.sin(roll / 2)
        cp, sp = math.cos(pitch / 2), math.sin(pitch / 2)
        cy, sy = math.cos(yaw / 2), math.sin(yaw / 2)
        q[:] = [cr * cp * cy + sr * sp * sy, sr * cp * cy - cr * sp * sy,
                cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy]
        # MuJoCo pitch convention: positive rotation about +y is nose DOWN; we want nose up
        self.data.qpos[:3] = pos
        self.data.qpos[3:7] = q
        self.data.qvel[:3] = vel_world
        self.data.qvel[3:6] = omega_body  # free joint angular vel is in local frame
        mujoco.mj_forward(self.model, self.data)

    def _pack(self):
        S = self.strips
        self._le = np.array([p.origin + p.shat * sc for (p, ds, sc, tab) in S])
        self._ch = np.array([p.chat for (p, *_ ) in S])
        self._sh = np.array([p.shat for (p, *_ ) in S])
        self._nh = np.array([p.nhat for (p, *_ ) in S])
        self._c = np.array([p.chord for (p, *_ ) in S])
        self._dA = np.array([p.chord * ds for (p, ds, sc, tab) in S])
        self._cla = np.array([p.cla for (p, *_ ) in S])
        self._tab = np.array([tab for (*_, tab) in S])

    def aero(self):
        if not hasattr(self, "_le"):
            self._pack()
        d = self.data
        R = d.xmat[self.bid].reshape(3, 3)       # body -> world
        v = d.qvel[:3]                            # world linear vel of the CG
        w_world = R @ d.qvel[3:6]
        ch, sh, nh = self._ch @ R.T, self._sh @ R.T, self._nh @ R.T
        le = self._le @ R.T                       # strip LE points rel. CG, world axes
        c = self._c[:, None]
        r34 = le + ch * 0.75 * c                  # sample flow at 3/4 chord
        wair = -(v + np.cross(w_world, r34))
        wair = wair - np.sum(wair * sh, 1)[:, None] * sh   # drop spanwise flow
        spd2 = np.maximum(np.sum(wair * wair, 1), 1e-10)
        spd = np.sqrt(spd2)
        wn = np.sum(wair * nh, 1)
        wc = np.sum(wair * ch, 1)
        a = np.arcsin(np.minimum(1.0, np.abs(wn) / spd))
        q = 0.5 * RHO * spd2
        sa, ca = np.sin(a), np.cos(a)
        cn = self._cla * sa * ca + CD90 * sa * sa
        sgn = np.where(wn >= 0, 1.0, -1.0)
        fwd = wc >= 0
        fade = np.where(fwd, ca * ca, 0.0)
        dcn = self._cla * self.tau * self._tab * fade
        mom = (self._cla / (2 * math.pi)) * self.dcm * self._tab * fade
        fn = (q * self._dA * (sgn * cn + dcn))[:, None] * nh
        wt = wair - wn[:, None] * nh
        wtn = np.maximum(np.linalg.norm(wt, axis=1), 1e-9)
        ft = (q * self._dA * 2 * CF / wtn)[:, None] * wt
        xcp = (0.25 + 0.25 * a / (math.pi / 2)) * self._c
        xcp = np.where(fwd, xcp, self._c - xcp)
        rcp = le + ch * xcp[:, None]
        f = fn + ft
        F = f.sum(0)
        T = np.cross(rcp, f).sum(0)
        T += ((mom * q * self._c * self._dA)[:, None] * np.cross(nh, ch)).sum(0)
        return F, T

    def step(self):
        F, T = self.aero()
        self.data.xfrc_applied[self.bid, :3] = F
        self.data.xfrc_applied[self.bid, 3:] = T
        mujoco.mj_step(self.model, self.data)

    def fly(self, t_max=12.0, record_every=0.01, z_floor=0.0):
        rec = []
        n_rec = int(round(record_every / self.model.opt.timestep))
        k = 0
        while self.data.time < t_max:
            if k % n_rec == 0:
                rec.append(self.snapshot())
            self.step()
            k += 1
            if self.data.qpos[2] < z_floor:
                break
            if not np.all(np.isfinite(self.data.qpos)):
                break
        rec.append(self.snapshot())
        return rec

    def snapshot(self):
        d = self.data
        R = d.xmat[self.bid].reshape(3, 3)
        v = d.qvel[:3].copy()
        # euler (ZYX) from R
        pitch = math.degrees(math.asin(max(-1, min(1, R[2, 0]))))  # nose-up positive
        roll = math.degrees(math.atan2(R[2, 1], R[2, 2]))
        yaw = math.degrees(math.atan2(R[1, 0], R[0, 0]))
        vb = R.T @ v
        alpha = math.degrees(math.atan2(-vb[2], vb[0]))
        beta = math.degrees(math.asin(max(-1, min(1, vb[1] / (np.linalg.norm(vb) + 1e-9)))))
        return dict(t=d.time, pos=d.qpos[:3].copy(), quat=d.qpos[3:7].copy(), vel=v,
                    omega=d.qvel[3:6].copy(), roll=roll, pitch=pitch, yaw=yaw,
                    alpha=alpha, beta=beta, speed=float(np.linalg.norm(v)))


def launch(d, speed=4.0, pitch=0.0, roll=0.0, height=1.8, heading=0.0, omega=(0, 0, 0),
           t_max=12.0, z_floor=0.0):
    g = Glider(d)
    # velocity along the nose direction (with requested pitch/heading)
    th, ps = math.radians(pitch), math.radians(heading)
    vel = speed * np.array([math.cos(th) * math.cos(ps), math.cos(th) * math.sin(ps), math.sin(th)])
    # MuJoCo: rotation about +y by +angle pitches nose down, so pass -pitch
    g.reset([0, 0, height], vel, (roll, -pitch, heading), omega)
    return g, g.fly(t_max=t_max, z_floor=z_floor)


def summarize(rec):
    t = np.array([r["t"] for r in rec])
    pos = np.array([r["pos"] for r in rec])
    tail = t > t[-1] * 0.5 if t[-1] > 2 else t >= 0
    speed = np.array([r["speed"] for r in rec])
    vz = np.array([r["vel"][2] for r in rec])
    roll = np.array([r["roll"] for r in rec])
    alpha = np.array([r["alpha"] for r in rec])
    yawrate = np.array([r["omega"][2] for r in rec])
    horiz = np.linalg.norm(pos[:, :2] - pos[0, :2], axis=1)
    path = np.sum(np.linalg.norm(np.diff(pos[:, :2], axis=0), axis=1))
    # turn radius from horizontal speed / heading rate in tail
    vh = np.linalg.norm(np.array([r["vel"][:2] for r in rec]), axis=1)
    hdg = np.unwrap(np.arctan2([r["vel"][1] for r in rec], [r["vel"][0] for r in rec]))
    if tail.sum() > 5:
        hr = np.gradient(hdg, t)[tail].mean()
        radius = vh[tail].mean() / abs(hr) if abs(hr) > 1e-3 else float("inf")
    else:
        hr, radius = 0, float("inf")
    return dict(time=t[-1], final_z=pos[-1, 2], dist=horiz[-1], path=path,
                speed=speed[tail].mean(), sink=-vz[tail].mean(), roll=roll[tail].mean(),
                alpha=alpha[tail].mean(), yaw_rate=math.degrees(hr), radius=radius,
                glide=(vh[tail].mean() / max(1e-6, -vz[tail].mean())),
                roll_std=roll[tail].std(), alpha_std=alpha[tail].std())
