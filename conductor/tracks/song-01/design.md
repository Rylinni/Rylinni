# Song 01: Design

Approved in brainstorming on 2026-12-03.

## Goal
Make the song that's in the artist's head, to a standard he'd proudly share with people (SoundCloud, friends). Claude Code does the production work. The artist brings the ideas and the taste, and reacts by listening. Build for this one song. If the process works, it can be reused for more songs later.

**Done means:** he would send it to friends without making excuses for it. It doesn't have to be cleared for a commercial release, but we still use royalty-free samples so that option stays open.

## Constraints
- **$0 budget.** Free and open-source tools only. The phone is the mic.
- **No production experience or vocabulary.** Feedback comes as A/B choices and plain reactions ("drums too busy").
- **Runs in a cloud session.** Claude can't hear audio, only analyze it with code. Renders are sent to the Claude app, and memos are uploaded from it.

## Starting material
- Melody or hook, lyrics or concept, and beat or rhythm ideas all exist in his head.
- Vocals: both rapping and singing, the "Hey Ya!" / Acid Rap mix.

## Target sound
- References: **OutKast – "Hey Ya!"** and **Chance the Rapper – "Juice" / "Cocoa Butter Kisses"**.
- Palette: funky, bouncy call-and-response energy; jazzy chords; swung drums that feel live; bright horns; gospel-style backing vocals; all over modern electronic bass and synths.

## Approaches considered
1. **All in code, in the cloud (chosen).** Nothing for him to install or learn, every version is saved in git, and the loop runs fast. Risk: free sampled horns and drums can sound less live, so we give extra rounds to groove.
2. Code makes the parts, he arranges in GarageBand. Rejected: puts the hands-on production work on someone with no experience, and Claude can't drive GarageBand.
3. Connect his Mac with Remote Control. Rejected for now: more setup, and his Mac would need to be on. We can revisit if the free sounds hit a ceiling.

## Phases
1. **Capture.** He records voice memos: hum the hook, rap or sing the lyrics, tap or beatbox the beat. One idea per memo.
2. **Lock the song.** Memos are turned into notes, tempo and key. We settle the structure, chords and full lyrics. Output: a rough sketch render and `lyrics.md`.
3. **Groove.** Drums and bass until it bounces. Most of the iteration rounds go here.
4. **Arrangement.** Keys, horns, synths and backing vocals.
5. **Vocals.** He records final takes in a closet full of clothes, which kills room echo. Claude cleans them up, pitch-corrects, tightens the rap timing and builds harmonies from his own takes.
6. **Mix and master.** Balance the parts, then match loudness and tonal balance to the references.

## The feedback loop
Claude renders a version, or an A/B pair, and sends it to the app. He listens on his phone and replies by voice or text. Claude edits and re-renders. Every render is saved as `renders/vNN.mp3` with a one-line note.

## Tools (all free)
- Memo to notes: Basic Pitch; librosa for tempo and key.
- Parts: Python generating MIDI.
- Instruments: free sampled pianos, horns and drum kits.
- Effects and mix: Spotify's Pedalboard.
- Vocals: open-source noise reduction, de-essing and pitch correction.
- Mastering: reference matching against the reference tracks. He uploads copies he owns; they are used only for analysis and are never committed.

## Files
```
conductor/tracks/song-01/
  design.md     this document
  lyrics.md     lyric sheet
  memos/        his uploads
  parts/        code that writes each instrument
  renders/      every version, each with a note
```

## Left to the builder
The exact sample libraries, the synth choices, the render pipeline details and the mix settings. Claude picks these and explains each choice in plain words.
