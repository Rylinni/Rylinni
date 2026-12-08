import { describe, expect, it } from "vitest";
import { captionLines, initialRoomState, roomReducer } from "./room-state";
import type { Segment } from "../../../shared/protocol";

const seg = (id: string, speaker: number | null, text: string, at: number, source: Segment["source"] = "speech"): Segment => ({
  id,
  speaker,
  text,
  at,
  source,
});

describe("captionLines", () => {
  it("merges consecutive lines by the same speaker and appends in-progress speech", () => {
    const lines = captionLines(
      [seg("1", 0, "What's that", 0), seg("2", 0, "hat called?", 500), seg("3", 1, "A capotain.", 1000), seg("4", 1, "Later.", 20000)],
      { speaker: 0, text: "No way" },
    );
    expect(lines.map((l) => [l.speaker, l.text, !!l.interim])).toEqual([
      [0, "What's that hat called?", false],
      [1, "A capotain.", false],
      [1, "Later.", false],
      [0, "No way", true],
    ]);
  });
});

describe("roomReducer", () => {
  it("applies a snapshot, then new finals clear in-progress speech", () => {
    let s = roomReducer(initialRoomState, {
      type: "message",
      now: 0,
      msg: {
        type: "snapshot",
        room: {
          id: "r",
          code: "ABCD",
          createdAt: 0,
          status: { listening: true, transcriber: "live" },
          segments: [],
          interim: { speaker: 0, text: "pull" },
          devices: [],
          screen: { card: null, selected: null, playback: null, scroll: 0, canGoBack: false },
          you: "me",
        },
      },
    });
    expect(s.code).toBe("ABCD");
    s = roomReducer(s, { type: "message", now: 1, msg: { type: "transcript.final", segments: [seg("1", 0, "Pull that up.", 1)] } });
    expect(s.interim).toBeNull();
    expect(s.segments).toHaveLength(1);
    s = roomReducer(s, { type: "message", now: 2, msg: { type: "status", status: { listening: false, transcriber: "off" } } });
    expect(s.level).toBe(0);
  });
});
