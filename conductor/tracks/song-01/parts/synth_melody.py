"""Render a melody MIDI with a soft, slightly electronic synth (not chiptune).

Two detuned band-limited saws + a quiet sine an octave down, smooth glides
between connected notes, soft attack/release, then lowpass, chorus, delay, reverb.

Usage: python synth_melody.py <melody.mid> <out.wav>
"""
import sys

import numpy as np
import pretty_midi
import soundfile as sf
from pedalboard import Chorus, Compressor, Delay, LadderFilter, Limiter, Pedalboard, Reverb

SR = 44100
GLIDE = 0.035     # seconds of pitch slide into a note that follows closely
ATTACK, RELEASE = 0.02, 0.09
DETUNE_CENTS = 8
HARMONICS = 14


def curves(notes, length):
    """Continuous frequency and amplitude curves for a monophonic line."""
    n = int(length * SR)
    freq = np.full(n, np.nan)
    amp = np.zeros(n)
    prev_end, prev_hz = -1.0, None
    for note in sorted(notes, key=lambda x: x.start):
        a, b = int(note.start * SR), min(n, int(note.end * SR))
        if b <= a:
            continue
        hz = pretty_midi.note_number_to_hz(note.pitch)
        seg = np.full(b - a, hz)
        if prev_hz and note.start - prev_end < 0.06:
            g = min(len(seg), int(GLIDE * SR))
            seg[:g] = np.geomspace(prev_hz, hz, g)
        freq[a:b] = seg
        env = np.ones(b - a)
        at = min(len(env), int(ATTACK * SR))
        env[:at] = np.linspace(0, 1, at)
        amp[a:b] = np.maximum(amp[a:b], env * note.velocity / 127)
        r = min(n - b, int(RELEASE * SR))  # release tail, holding the pitch
        if r > 0:
            amp[b:b + r] = np.maximum(amp[b:b + r], np.linspace(1, 0, r) * note.velocity / 127)
            freq[b:b + r] = np.where(np.isnan(freq[b:b + r]), hz, freq[b:b + r])
        prev_end, prev_hz = note.end, hz
    # fill silent gaps with the last pitch so phase stays continuous
    last = 220.0
    for i in np.where(np.isnan(freq))[0]:
        freq[i] = last if i == 0 or np.isnan(freq[i - 1]) else freq[i - 1]
    return np.nan_to_num(freq, nan=last), amp


def saw(freq):
    phase = 2 * np.pi * np.cumsum(freq) / SR
    out = np.zeros_like(freq)
    for k in range(1, HARMONICS + 1):
        out += np.where(k * freq < SR / 2.2, np.sin(k * phase) / k, 0)
    return out


def main(mid, out):
    pm = pretty_midi.PrettyMIDI(mid)
    notes = pm.instruments[0].notes
    length = pm.get_end_time() + 3
    freq, amp = curves(notes, length)
    d = 2 ** (DETUNE_CENTS / 1200)
    l = saw(freq * d) + 0.6 * saw(freq / d)
    r = saw(freq / d) + 0.6 * saw(freq * d)
    sub = np.sin(2 * np.pi * np.cumsum(freq / 2) / SR) * 0.35
    smooth = np.convolve(amp, np.ones(64) / 64, mode="same")  # de-click
    stereo = np.stack([(l + sub) * smooth, (r + sub) * smooth]).astype(np.float32) * 0.3
    board = Pedalboard([
        LadderFilter(mode=LadderFilter.Mode.LPF24, cutoff_hz=2600, resonance=0.15),
        Compressor(threshold_db=-18, ratio=2.5),
        Chorus(rate_hz=0.6, depth=0.2, mix=0.3),
        Delay(delay_seconds=0.39, feedback=0.22, mix=0.14),
        Reverb(room_size=0.45, wet_level=0.2, dry_level=0.85),
        Limiter(threshold_db=-1.0),
    ])
    audio = board(stereo, SR).T
    audio = audio / max(1e-6, np.abs(audio).max()) * 0.89
    sf.write(out, audio, SR)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
