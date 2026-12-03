"""Turn a hummed voice memo into a clean melody MIDI file.

- pYIN pitch tracking + onset detection, so repeated hummed notes stay separate
- follows the singer's tuning drift with a sliding window fitted to the song's key
- snaps every note to the key's scale (F# major by default)
- keeps the natural timing (no grid quantizing); drops noise blips

Usage: python extract_melody.py <memo audio> <out.mid> [--key F#] [--transpose 12]
"""
import argparse

import librosa
import numpy as np
import pretty_midi
import soundfile as sf

MAJOR = np.array([0, 2, 4, 5, 7, 9, 11])
HOP = 256
SR = 22050


def track(path):
    y, sr = sf.read(path, dtype="float32")
    if y.ndim > 1:
        y = y.mean(1)
    y = librosa.resample(y, orig_sr=sr, target_sr=SR)
    f0, voiced, _ = librosa.pyin(y, fmin=80, fmax=800, sr=SR, frame_length=2048, hop_length=HOP)
    midi = librosa.hz_to_midi(f0)
    onsets = librosa.onset.onset_detect(y=y, sr=SR, hop_length=HOP, backtrack=True, units="frames", delta=0.05)
    return midi, voiced, list(onsets) + [len(midi)]


def segment(midi, voiced, bounds):
    """Raw notes: [start_s, end_s, median_midi] split at onsets and pitch jumps."""
    notes = []

    def flush(c):
        if len(c) >= 4:
            notes.append([c[0] * HOP / SR, (c[-1] + 1) * HOP / SR, float(np.median(midi[c]))])

    for a, b in zip(bounds[:-1], bounds[1:]):
        frames = [i for i in range(a, b) if voiced[i] and not np.isnan(midi[i])]
        if not frames:
            continue
        cur = [frames[0]]
        for i in frames[1:]:
            if i - cur[-1] > 3 or abs(midi[i] - np.median(midi[cur[-6:]])) > 0.8:
                flush(cur)
                cur = [i]
            else:
                cur.append(i)
        flush(cur)
    return notes


def key_error(pitches, weights, tonic, offset):
    x = (pitches - offset - tonic) % 12
    d = np.min([np.minimum(abs(x - s), 12 - abs(x - s)) for s in MAJOR], axis=0)
    return float((d * weights).sum() / weights.sum())


def snap(notes, tonic, window=8.0):
    """Per note: best tuning offset in a window around it (continuous), then snap to scale."""
    t = np.array([n[0] for n in notes])
    p = np.array([n[2] for n in notes])
    w = np.array([n[1] - n[0] for n in notes])
    offsets = np.arange(-0.5, 0.5, 0.05)
    prev = 0.0
    out = []
    for i, n in enumerate(notes):
        m = abs(t - t[i]) < window / 2
        errs = np.array([key_error(p[m], w[m], tonic, o) for o in offsets])
        # prefer offsets close to the previous one (tuning drifts smoothly)
        cost = errs + 0.15 * np.minimum(abs(offsets - prev), 1 - abs(offsets - prev))
        off = offsets[int(np.argmin(cost))]
        prev = off
        x = p[i] - off
        cands = [k for k in range(int(x) - 2, int(x) + 3) if (k - tonic) % 12 in MAJOR]
        out.append([n[0], n[1], min(cands, key=lambda k: abs(k - x))])
    return out


def clean(notes, low=45, min_len=0.08):
    notes = [n for n in notes if n[2] >= low]
    merged = []
    for n in notes:
        if merged and n[1] - n[0] < min_len:
            if n[0] - merged[-1][1] < 0.05:  # short blip right after a note: absorb it
                merged[-1][1] = n[1]
            continue
        if merged and n[2] == merged[-1][2] and n[0] - merged[-1][1] < 0.02:
            merged[-1][1] = n[1]  # same pitch, no gap: one held note
            continue
        merged.append(list(n))
    return merged


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("out")
    ap.add_argument("--key", default="F#")
    ap.add_argument("--transpose", type=int, default=0)
    a = ap.parse_args()
    tonic = librosa.note_to_midi(a.key + "4") % 12
    midi, voiced, bounds = track(a.audio)
    notes = clean(snap(segment(midi, voiced, bounds), tonic))
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(program=81, name="melody")
    for s, e, p in notes:
        inst.notes.append(pretty_midi.Note(velocity=96, pitch=p + a.transpose, start=s, end=e))
    pm.instruments.append(inst)
    pm.write(a.out)
    lo, hi = min(n[2] for n in notes), max(n[2] for n in notes)
    print(f"{len(notes)} notes, {notes[-1][1]:.1f}s, range "
          f"{librosa.midi_to_note(lo + a.transpose, unicode=False)}-{librosa.midi_to_note(hi + a.transpose, unicode=False)}")


if __name__ == "__main__":
    main()
