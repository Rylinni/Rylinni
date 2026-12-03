"""Hook sketch v01: 'say you love me' over a bouncy F# major groove.

Writes MIDI per instrument, renders each with FluidSynth (free GM soundfont),
mixes with Pedalboard, and exports an mp3.

Usage: python hook_sketch.py <out_dir>
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
import pretty_midi
import soundfile as sf
from pedalboard import Compressor, Gain, HighpassFilter, Limiter, Pedalboard, Reverb

BPM = 115
BEAT = 60 / BPM
E = BEAT / 2  # eighth note in seconds
SWING = 0.10  # delay of off-beat 16ths, as a fraction of a 16th
SF2 = "/usr/share/sounds/sf2/FluidR3_GM.sf2"
SR = 44100
BAR = 4 * BEAT

N = {n: pretty_midi.note_name_to_number(n) for n in
     ["F#2", "G#2", "C#2", "D#2", "E#2", "F#3", "G#3", "A#3", "B3", "C#4", "E#3",
      "D#3", "F#4", "G#4", "A#4", "B4", "C#5", "E#4"]}

# --- Hook melody, taken from the memos (eighth-note lengths) -------------------
# A: "just say you love me"        (memo 83, ~22s)
# B: "you can try to say you love me" (memo 81, ~5s, the higher answer)
# C: "please don't go"             (memo 83, ~18s, reaching up to C#)
A = [(None, 2), ("G#4", 1), ("G#4", 1), ("A#4", 1), ("G#4", 1), ("G#4", 2),
     ("F#4", 1), ("E#4", 1), ("A#4", 2), ("F#4", 4)]
B = [(None, 1), ("B4", 1), ("B4", 1), ("A#4", 1), ("G#4", 1), ("B4", 1), ("G#4", 1),
     ("B4", 1), ("A#4", 2), ("G#4", 2), ("F#4", 2), (None, 2)]
C = [(None, 2), ("G#4", 2), ("G#4", 2), ("C#5", 8), (None, 2)]
PHRASE = A + B + A + C  # 8 bars

# Chords, one per bar: I - vi - ii - V  (F#maj7, D#m7, G#m7, C#9), jazzy and bright
CHORDS = [
    ("F#2", ["F#3", "A#3", "C#4", "E#4"]),
    ("D#2", ["F#3", "A#3", "C#4", "D#3"]),
    ("G#2", ["F#3", "B3", "D#3", "G#3"]),
    ("C#2", ["E#3", "B3", "D#3", "G#3"]),
]


def nn(name):
    return pretty_midi.note_name_to_number(name)


def swing(t):
    """Push off-beat 16ths late for a little bounce."""
    s16 = BEAT / 4
    idx = round(t / s16)
    if abs(t - idx * s16) < 1e-6 and idx % 2 == 1:
        return t + SWING * s16
    return t


def add(inst, pitch, start, dur, vel):
    inst.notes.append(pretty_midi.Note(velocity=vel, pitch=pitch,
                                       start=swing(start), end=swing(start) + dur))


def build(bars_total=16):
    parts = {}

    # Lead melody (stands in for your voice for now)
    lead = pretty_midi.Instrument(program=80, name="lead")
    t = 0.0
    for rep in range(bars_total // 8):
        for note, length in PHRASE:
            if note:
                add(lead, nn(note), t, length * E * 0.92, 92)
            t += length * E
    parts["lead"] = lead

    # Rhodes chords: offbeat-pushed stabs for bounce
    keys = pretty_midi.Instrument(program=4, name="keys")
    # Bass: synth bass, root on 1, octave pop on the 'and' of 2, walk on 4-and
    bass = pretty_midi.Instrument(program=38, name="bass")
    # Horns: short stabs on the 'and' of 4 into the next bar (hook, second pass)
    horns = pretty_midi.Instrument(program=61, name="horns")
    # Choir pad on second pass, gospel colour
    choir = pretty_midi.Instrument(program=52, name="choir")

    for bar in range(bars_total):
        root, voicing = CHORDS[bar % 4]
        b0 = bar * BAR
        for start, dur in [(0, 1.5 * BEAT), (1.5 * BEAT, 0.5 * BEAT),
                           (2.5 * BEAT, 1.0 * BEAT), (3.5 * BEAT, 0.4 * BEAT)]:
            for p in voicing:
                add(keys, nn(p), b0 + start, dur * 0.9, 70)
        r = nn(root)
        for start, p, dur, v in [(0, r, 0.9 * BEAT, 105), (1.5 * BEAT, r + 12, 0.3 * BEAT, 90),
                                 (2 * BEAT, r, 0.4 * BEAT, 95), (3 * BEAT, r + 7, 0.4 * BEAT, 90),
                                 (3.5 * BEAT, r + 10, 0.3 * BEAT, 85)]:
            add(bass, p, b0 + start, dur, v)
        if bar >= 8:
            for p in voicing:
                add(horns, nn(p) + 12, b0 + 3.5 * BEAT, 0.35 * BEAT, 88)
            for p in voicing[:3]:
                add(choir, nn(p) + 12, b0, BAR * 0.98, 55)

    # Drums (GM channel 10): kick, clap on 2 & 4, swung shaker 16ths, open hat offbeats
    drums = pretty_midi.Instrument(program=0, is_drum=True, name="drums")
    for bar in range(bars_total):
        b0 = bar * BAR
        for k in [0, 1.5, 2.0, 2.75]:
            add(drums, 36, b0 + k * BEAT, 0.1, 115)
        for c in [1, 3]:
            add(drums, 39, b0 + c * BEAT, 0.1, 110)
            add(drums, 38, b0 + c * BEAT, 0.1, 70)
        for s in range(16):
            add(drums, 70, b0 + s * BEAT / 4, 0.05, 60 + (20 if s % 2 == 0 else 0))
        for o in [0.5, 1.5, 2.5, 3.5]:
            add(drums, 46, b0 + o * BEAT, 0.1, 55)
    parts["keys"], parts["bass"], parts["horns"], parts["choir"], parts["drums"] = (
        keys, bass, horns, choir, drums)
    return parts


def render(inst, path):
    pm = pretty_midi.PrettyMIDI(initial_tempo=BPM)
    pm.instruments.append(inst)
    mid = path.with_suffix(".mid")
    pm.write(str(mid))
    subprocess.run(["fluidsynth", "-ni", "-g", "0.8", "-r", str(SR), "-F", str(path), SF2, str(mid)],
                   check=True, capture_output=True)
    audio, _ = sf.read(path, dtype="float32", always_2d=True)
    return audio


FX = {
    "lead":  (Pedalboard([HighpassFilter(200), Compressor(-18, 3), Reverb(0.35, wet_level=0.18)]), 0.28),
    "keys":  (Pedalboard([HighpassFilter(150), Compressor(-20, 2), Reverb(0.3, wet_level=0.12)]), 0.55),
    "bass":  (Pedalboard([Compressor(-16, 4), Gain(2)]), 0.9),
    "horns": (Pedalboard([HighpassFilter(250), Reverb(0.25, wet_level=0.15)]), 0.7),
    "choir": (Pedalboard([HighpassFilter(250), Reverb(0.6, wet_level=0.3)]), 0.6),
    "drums": (Pedalboard([Compressor(-14, 3), Gain(4)]), 1.0),
}


def main(out_dir):
    out = Path(out_dir)
    stems = out / "stems"
    stems.mkdir(parents=True, exist_ok=True)
    mixed = None
    for name, inst in build().items():
        audio = render(inst, stems / f"{name}.wav")
        board, level = FX[name]
        audio = board(audio.T, SR).T * level
        mixed = audio if mixed is None else _sum(mixed, audio)
    master = Pedalboard([Compressor(-10, 2, attack_ms=10, release_ms=150), Limiter(-1.0)])
    mixed = master(mixed.T, SR).T
    mixed = mixed / max(1e-6, np.abs(mixed).max()) * 0.89
    wav = out / "mix.wav"
    sf.write(wav, mixed, SR)
    return wav


def _sum(a, b):
    n = max(len(a), len(b))
    pad = lambda x: np.pad(x, ((0, n - len(x)), (0, 0)))
    return pad(a) + pad(b)


if __name__ == "__main__":
    print(main(sys.argv[1]))
