import { describe, expect, it } from "vitest";
import type { Card, ImageResult, ScreenState } from "../../shared/protocol.js";
import { Screen } from "../src/jamie/screen.js";

const img = (n: number): ImageResult => ({ url: `https://x/${n}.jpg`, thumb: `https://x/${n}t.jpg`, title: `${n}`, pageUrl: "https://x", source: "x" });
const card = (id: string, imageCount = 0): Card => ({
  id,
  createdAt: 0,
  topic: id,
  line: null,
  status: "ready",
  body: imageCount ? { kind: "images", query: id, images: Array.from({ length: imageCount }, (_, i) => img(i)) } : { kind: "note" },
  sources: [],
});

function setup() {
  const states: ScreenState[] = [];
  return { screen: new Screen((s) => states.push(s)), states };
}

describe("Screen", () => {
  it("shows, selects, steps through and closes images", () => {
    const { screen, states } = setup();
    screen.show(card("hats", 20));
    expect(screen.apply({ kind: "select", index: 2 })).toBe(true);
    expect(screen.apply({ kind: "next" })).toBe(true);
    expect(states.at(-1)!.selected).toBe(3);
    expect(screen.apply({ kind: "select", index: 99 })).toBe(false);
    screen.apply({ kind: "back" });
    expect(states.at(-1)!.selected).toBeNull();
    screen.apply({ kind: "close" });
    expect(states.at(-1)!.card).toBeNull();
    // "Go back" after closing brings it back.
    screen.apply({ kind: "back" });
    expect(states.at(-1)!.card?.id).toBe("hats");
  });

  it("scrolls within bounds, and scrolling with a picture open steps through pictures", () => {
    const { screen, states } = setup();
    screen.show(card("hats", 20)); // 3 steps: 0, 1, 2
    expect(screen.apply({ kind: "scroll", direction: "up" })).toBe(false);
    screen.apply({ kind: "scroll", direction: "down" });
    screen.apply({ kind: "scroll", direction: "down" });
    expect(screen.apply({ kind: "scroll", direction: "down" })).toBe(false);
    expect(states.at(-1)!.scroll).toBe(2);
    screen.apply({ kind: "select", index: 0 });
    screen.apply({ kind: "scroll", direction: "down" });
    expect(states.at(-1)!.selected).toBe(1);
  });

  it("goes back through earlier cards, and a new card drops the forward history", () => {
    const { screen, states } = setup();
    screen.show(card("a"));
    screen.show(card("b"));
    expect(states.at(-1)!.canGoBack).toBe(true);
    screen.apply({ kind: "back" });
    expect(states.at(-1)!.card?.id).toBe("a");
    expect(states.at(-1)!.canGoBack).toBe(false);
    screen.show(card("c"));
    screen.apply({ kind: "back" });
    expect(states.at(-1)!.card?.id).toBe("a");
  });

  it("updates a card in place and only redraws the one showing", () => {
    const { screen, states } = setup();
    screen.show(card("a"));
    screen.show(card("b"));
    const before = states.length;
    screen.update("a", { line: "hidden update" });
    expect(states.length).toBe(before);
    screen.update("b", { line: "Here it is." });
    expect(states.at(-1)!.card?.line).toBe("Here it is.");
  });
});
