"""Hook sketch v02: faster and funkier.

Changes from v01 (feedback: "too much like Last Christmas / Mario, more speed and funk"):
- chords: I-vi-ii-V (the "Last Christmas" loop) -> funk vamp F#maj9 | Bmaj9 | F#maj9 | C#9sus
- keys: sustained Rhodes -> clavinet 16th chops + muted-guitar chanks on 2 & 4
- bass: synth bass -> syncopated slap bass with octave pops and chromatic approach notes
- drums: 16th-note funk pattern with ghost snares
- lead: square wave (chiptune) -> alto sax, early pushes and timing wobble
- choir dropped for now; horns stab on the second pass

Usage: python hook_v02.py <out_dir> <bpm>
"""
import random
import subprocess
import sys
from pathlib import Path

import numpy as np
import pretty_midi
import soundfile as sf
from pedalboard import Compressor, Gain, HighpassFilter, Limiter, Pedalboard, Reverb

SF2 = "/usr/share/sounds/sf2/FluidR3_GM.sf2"
SR = 44100
SWING = 0.12  # off-beat 16ths pushed late, fraction of a 16th

# Hook melody from the memos (eighth-note lengths), same notes as v01
A = [(None, 2), ("G#4", 1), ("G#4", 1), ("A#4", 1), ("G#4", 1), ("G#4", 2),
     ("F#4", 1), ("E#4", 1), ("A#4", 2), ("F#4", 4)]
B = [(None, 1), ("B4", 1), ("B4", 1), ("A#4", 1), ("G#4", 1), ("B4", 1), ("G#4", 1),
     ("B4", 1), ("A#4", 2), ("G#4", 2), ("F#4", 2), (None, 2)]
C = [(None, 2), ("G#4", 2), ("G#4", 2), ("C#5", 8), (None, 2)]
PHRASE = A + B + A + C

# root, rootless upper voicing
CHORDS = [
    ("F#2", ["A#3", "C#4", "E#4", "G#4"]),  # F#maj9
    ("B1",  ["A#3", "C#4", "D#4", "F#4"]),  # Bmaj9
    ("F#2", ["A#3", "C#4", "E#4", "G#4"]),  # F#maj9
    ("C#2", ["B3", "D#4", "F#4", "G#4"]),   # C#9sus
]

rng = random.Random(7)


def nn(name):
    return pretty_midi.note_name_to_number(name)


class Grid:
    def __init__(self, bpm):
        self.s16 = 60 / bpm / 4
        self.bar = 16 * self.s16

    def t(self, bar, step):
        base = bar * self.bar + step * self.s16
        if step % 2 == 1:
            base += SWING * self.s16
        return base


def add(inst, pitch, start, dur, vel, jitter=0.006):
    start = max(0.0, start + rng.uniform(-jitter, jitter))
    vel = int(max(1, min(127, vel + rng.randint(-6, 6))))
    inst.notes.append(pretty_midi.Note(velocity=vel, pitch=pitch, start=start, end=start + dur))


def build(bpm, bars=16):
    g = Grid(bpm)
    lead = pretty_midi.Instrument(program=65, name="lead")      # alto sax
    clav = pretty_midi.Instrument(program=7, name="clav")       # clavinet
    gtr = pretty_midi.Instrument(program=28, name="gtr")        # muted guitar
    bass = pretty_midi.Instrument(program=36, name="bass")      # slap bass 1
    horns = pretty_midi.Instrument(program=61, name="horns")    # brass section
    drums = pretty_midi.Instrument(program=0, is_drum=True, name="drums")

    # Lead: melody in eighths (2 steps), notes after a rest pushed a 16th early
    step = 0
    for _ in range(bars // 8):
        prev_rest = True
        for note, length in PHRASE:
            n_steps = length * 2
            if note:
                s = step - 1 if prev_rest and step > 0 else step
                start = s * g.s16 + (SWING * g.s16 if s % 2 else 0)
                add(lead, nn(note), start, n_steps * g.s16 * 0.95 + (g.s16 if s < step else 0), 96, 0.012)
            prev_rest = note is None
            step += n_steps

    for bar in range(bars):
        root, names = CHORDS[bar % 4]
        voicing = [nn(p) for p in names]
        nxt = nn(CHORDS[(bar + 1) % 4][0])
        r = nn(root)
        alt = bar % 2  # two-bar variation

        # Drums
        kicks = [0, 3, 6, 10] if not alt else [0, 3, 8, 10, 13]
        for k in kicks:
            add(drums, 36, g.t(bar, k), 0.1, 118)
        for s in [4, 12]:
            add(drums, 38, g.t(bar, s), 0.1, 118)
            add(drums, 39, g.t(bar, s), 0.1, 70)
        for s in [2, 7, 9, 15] if not alt else [2, 7, 11, 14]:
            add(drums, 38, g.t(bar, s), 0.05, 34)
        for s in range(16):
            if s == 14:
                add(drums, 46, g.t(bar, s), 0.1, 80)
            else:
                add(drums, 42, g.t(bar, s), 0.05, 82 if s % 4 == 0 else (66 if s % 2 == 0 else 48))

        # Bass: root, octave pops, fifth, chromatic approach into next chord
        line = [(0, r, 2, 118), (3, r + 12, 1, 100), (5, r, 1, 80), (6, r, 1, 105),
                (7, r + 12, 1, 95), (10, r + 7, 2, 105), (12, r + 12, 1, 95),
                (14, r + 10 if bar % 4 == 3 else r + 7, 1, 90), (15, nxt - 1, 1, 100)]
        for s, p, d, v in line:
            add(bass, p, g.t(bar, s), d * g.s16 * 0.8, v)

        # Clavinet chops and guitar chanks
        for s in [2, 3, 6, 10, 11, 14] if not alt else [2, 6, 7, 10, 13, 14]:
            for p in voicing:
                add(clav, p, g.t(bar, s), g.s16 * 0.55, 78)
        for s in [4, 12]:
            for p in voicing[:3]:
                add(gtr, p + 12, g.t(bar, s), g.s16 * 0.5, 85)

        # Horn stabs on the second pass
        if bar >= 8 and alt:
            for s in [7, 14]:
                for p in voicing:
                    add(horns, p + 12, g.t(bar, s), g.s16 * 0.9, 95)

    return {"lead": lead, "clav": clav, "gtr": gtr, "bass": bass, "horns": horns, "drums": drums}


FX = {
    "lead":  (Pedalboard([HighpassFilter(180), Compressor(-18, 3), Reverb(0.3, wet_level=0.15)]), 1.1),
    "clav":  (Pedalboard([HighpassFilter(200), Compressor(-18, 3)]), 0.8),
    "gtr":   (Pedalboard([HighpassFilter(300), Reverb(0.2, wet_level=0.1)]), 1.5),
    "bass":  (Pedalboard([Compressor(-16, 4), Gain(3)]), 0.9),
    "horns": (Pedalboard([HighpassFilter(250), Reverb(0.25, wet_level=0.15)]), 1.2),
    "drums": (Pedalboard([Compressor(-14, 3), Gain(4)]), 1.0),
}


def render(inst, path, bpm):
    pm = pretty_midi.PrettyMIDI(initial_tempo=bpm)
    pm.instruments.append(inst)
    mid = path.with_suffix(".mid")
    pm.write(str(mid))
    subprocess.run(["fluidsynth", "-ni", "-g", "0.8", "-r", str(SR), "-F", str(path), SF2, str(mid)],
                   check=True, capture_output=True)
    audio, _ = sf.read(path, dtype="float32", always_2d=True)
    return audio


def _sum(a, b):
    n = max(len(a), len(b))
    pad = lambda x: np.pad(x, ((0, n - len(x)), (0, 0)))
    return pad(a) + pad(b)


def main(out_dir, bpm):
    out = Path(out_dir)
    (out / "stems").mkdir(parents=True, exist_ok=True)
    mixed = None
    levels = {}
    for name, inst in build(bpm).items():
        audio = render(inst, out / "stems" / f"{name}.wav", bpm)
        board, level = FX[name]
        audio = board(audio.T, SR).T * level
        levels[name] = 20 * np.log10(np.sqrt((audio ** 2).mean()) + 1e-9)
        mixed = audio if mixed is None else _sum(mixed, audio)
    mixed = Pedalboard([Compressor(-10, 2, attack_ms=10, release_ms=150), Limiter(-1.0)])(mixed.T, SR).T
    mixed = mixed / max(1e-6, np.abs(mixed).max()) * 0.89
    sf.write(out / "mix.wav", mixed, SR)
    print({k: round(v, 1) for k, v in levels.items()})


if __name__ == "__main__":
    main(sys.argv[1], float(sys.argv[2]))
