import { describe, expect, it } from "vitest";
import { detectCommand, explicitSubject } from "../src/jamie/commands.js";

const idle = { screenActive: false, showingImages: false };
const images = { screenActive: true, showingImages: true };
const fact = { screenActive: true, showingImages: false };

describe("pull-up requests", () => {
  it.each([
    "Pull that up.",
    "Jamie, pull that up.",
    "Can you pull it up?",
    "Jamie, can you pull up the Tower of London?",
    "Pull up a picture of a capotain.",
    "Jamie pull up the guy who won the Tour de France in 1999 the one who got stripped",
    "Look that up.",
    "Google it.",
    "Jamie, look up how tall the Burj Khalifa is.",
    "Show me a picture.",
    "Jamie, what does a capotain look like?",
    "Jamie, who won the 1999 Tour de France?",
    "Jamie, find that video.",
    "Bring that up, Jamie.",
  ])("triggers on %j", (text) => {
    expect(detectCommand(text, idle)).toEqual({ kind: "pull_up" });
  });

  it.each([
    "I'll pull up to the house around six.",
    "Pull up a chair.",
    "I was doing pull ups all morning.",
    "We pulled up outside and the place was closed.",
    "I'll look it up later when I get home tonight after dinner.",
    "You should show me a picture of your dog sometime when you get a chance.",
    "So we were at this concert in Belize in April.",
    "What does that even mean?",
    "Jamie Foxx was in that movie with the guy from the other movie and it was great.",
  ])("ignores %j", (text) => {
    expect(detectCommand(text, idle)).toBeNull();
  });
});

describe("navigation", () => {
  it.each([
    ["Scroll down.", { kind: "scroll", direction: "down" }],
    ["Jamie, scroll down a little.", { kind: "scroll", direction: "down" }],
    ["Keep going.", { kind: "scroll", direction: "down" }],
    ["Scroll back up.", { kind: "scroll", direction: "up" }],
    ["Show the third one.", { kind: "select", index: 2 }],
    ["Jamie, the second picture.", { kind: "select", index: 1 }],
    ["Number five.", { kind: "select", index: 4 }],
    ["Show me number 3.", { kind: "select", index: 2 }],
    ["Click the 4th one", { kind: "select", index: 3 }],
    ["Next one.", { kind: "next" }],
    ["Previous.", { kind: "previous" }],
    ["Go back.", { kind: "back" }],
    ["Zoom in.", { kind: "select", index: 0 }],
    ["Close it.", { kind: "close" }],
    ["Okay, take that down.", { kind: "close" }],
    ["Jamie, clear the screen.", { kind: "close" }],
  ])("%j → %o", (text, command) => {
    expect(detectCommand(text, images)).toEqual({ kind: "nav", command });
  });

  it("needs something on screen", () => {
    expect(detectCommand("Scroll down.", idle)).toBeNull();
    expect(detectCommand("Close it.", idle)).toBeNull();
  });

  it("only picks images when images are showing", () => {
    expect(detectCommand("The third one.", fact)).toBeNull();
    expect(detectCommand("Close it.", fact)).toEqual({ kind: "nav", command: { kind: "close" } });
  });

  it("ignores navigation words in longer passing remarks", () => {
    expect(detectCommand("I think we should go back to the hotel after this.", images)).toBeNull();
    expect(detectCommand("The first one was way better than the sequel honestly.", images)).toBeNull();
    expect(detectCommand("Then the market went down a little bit in March.", images)).toBeNull();
  });

  it("prefers navigation over a new pull-up for short commands", () => {
    expect(detectCommand("Jamie, scroll down.", images)).toEqual({ kind: "nav", command: { kind: "scroll", direction: "down" } });
  });
});

describe("explicitSubject", () => {
  it.each([
    ["Jamie, pull up the Eiffel Tower.", "the eiffel tower"],
    ["Pull up a picture of a capotain hat please", "capotain hat"],
    ["Pull that up.", ""],
    ["Can you look it up?", ""],
  ])("%j → %j", (text, subject) => {
    expect(explicitSubject(text)).toBe(subject);
  });
});
