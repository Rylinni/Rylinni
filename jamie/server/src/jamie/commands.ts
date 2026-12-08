import type { NavCommand } from "../../../shared/protocol.js";

/**
 * Spots explicit requests in what was just said: "pull that up", "scroll down",
 * "show the third one", "close it". This runs on every utterance, so it is plain
 * pattern matching: instant and free. Working out *what* to pull up is Claude's job.
 */
export type Detected = { kind: "pull_up" } | { kind: "nav"; command: NavCommand };

export interface DetectContext {
  /** Something is on screen, so navigation commands make sense. */
  screenActive: boolean;
  /** The screen is showing a set of images. */
  showingImages: boolean;
}

const NAME = /\b(jamie|jaime|jamey|jaimie)\b/;

const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4, "5th": 5, "6th": 6, "7th": 7, "8th": 8,
  "9th": 9, "10th": 10,
};
const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(a|an) /, "");
}

function wordCount(t: string): number {
  return t ? t.split(" ").length : 0;
}

/** Words that are the command itself or filler, so "Jamie, scroll down please" still counts as short. */
function contentWords(t: string): number {
  return wordCount(t.replace(NAME, "").replace(/\b(hey|ok|okay|yo|um|uh|please|can you|could you|real quick|now)\b/g, "").trim());
}

function detectNav(t: string, ctx: DetectContext): NavCommand | null {
  if (/\b(close|clear|hide|kill) (it|that|this|the screen|the picture|the pictures|that out)\b|\b(take|get) (it|that|this) (down|off)\b|\bclear (the )?screen\b|^(close|clear)( it)?$/.test(t)) {
    return { kind: "close" };
  }
  if (/\b(scroll|go|move|keep going) down\b|\bkeep (scrolling|going)\b|^scroll$|\bdown a (bit|little)\b|\bscroll more\b/.test(t)) {
    return { kind: "scroll", direction: "down" };
  }
  if (/\b(scroll|go|move) (back )?up\b|\bup a (bit|little)\b/.test(t)) {
    return { kind: "scroll", direction: "up" };
  }
  if (ctx.showingImages) {
    const ord = t.match(/\b(?:the )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|\d{1,2}(?:st|nd|rd|th))\b(?: (?:one|picture|image|photo|pic))?/);
    const num = t.match(/\b(?:number|picture|image|photo|pic) (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})\b/);
    const n = ord ? ORDINALS[ord[1]] : num ? (NUMBERS[num[1]] ?? Number(num[1])) : undefined;
    if (n && n >= 1 && n <= 60) return { kind: "select", index: n - 1 };
    if (/\b(zoom in|make it bigger|bigger)\b/.test(t)) return { kind: "select", index: 0 };
    if (/\bnext( one| picture| image| photo| pic)?\b/.test(t)) return { kind: "next" };
    if (/\b(previous|go back one|back one)( one| picture| image| photo| pic)?\b/.test(t)) return { kind: "previous" };
  }
  if (/\bzoom out\b|\bsmaller\b/.test(t)) return { kind: "back" };
  if (/\b(go back|back)\b/.test(t)) return { kind: "back" };
  return null;
}

/** "pull up a chair", "pulled up to the house", "do pull ups": not requests. */
const PULL_UP_NOT_A_REQUEST = /\bpull (it |that |the car |the truck )?up (to|at|outside|in front|next|beside|alongside|a chair|a seat|your chair|my chair|chairs)\b|\b(do|doing|did) pull ups?\b/;

function detectPullUp(t: string, named: boolean, short: boolean): boolean {
  if (PULL_UP_NOT_A_REQUEST.test(t)) return false;
  const pull = /\bpull (it |that |this |those |them |him |her |em |the |a |an |up |some |his |their )?.{0,40}?\bup\b|\bpull up\b/.test(t);
  if (pull && (named || wordCount(t) <= 14)) return true;
  const ask =
    /\b(look|bring|google|search) (it|that|this|them|him|her) up\b|\b(look|bring) up\b|\bgoogle (it|that|this)\b|\bsearch (for )?(it|that)\b/.test(t) ||
    /\b(show|find|get) (me|us)? ?(a |an |the |some )?(picture|photo|image|pic|video|clip|map)s?\b/.test(t) ||
    /\bwhat (does|did) (it|that|this|he|she|they|a|an|the) .{0,30}look like\b/.test(t);
  if (ask && (named || short)) return true;
  // "Jamie, show us the ...", "Jamie, find the ...", "Jamie, what's the ..."
  if (named && /\b(jamie|jaime|jamey|jaimie) (can you |could you |would you |please )?(show|find|pull|look|google|search|get|check|bring|what|who|how|when|where|is|was|did|does)\b/.test(t)) {
    return true;
  }
  return false;
}

export function detectCommand(utterance: string, ctx: DetectContext): Detected | null {
  const t = normalize(utterance);
  if (!t) return null;
  const named = NAME.test(t);
  // Navigation must be short ("scroll down", "Jamie, the third one") so passing remarks don't move the screen.
  if (ctx.screenActive && (named ? contentWords(t) <= 7 : wordCount(t) <= 5)) {
    const command = detectNav(t, ctx);
    if (command) return { kind: "nav", command };
  }
  if (detectPullUp(t, named, wordCount(t) <= 6)) return { kind: "pull_up" };
  return null;
}

/** Strips the request words, leaving the subject if one was named ("Jamie, pull up the Eiffel Tower" → "the Eiffel Tower"). */
export function explicitSubject(utterance: string): string {
  return normalize(utterance)
    .replace(NAME, " ")
    .replace(/\b(hey|ok|okay|yo|um|uh|please|can you|could you|would you|real quick|for me|for us|on the screen|on screen)\b/g, " ")
    .replace(/\b(pull|bring|look|google|search for|search|show|find|get) (me |us )?(up )?/g, " ")
    .replace(/\b(that|it|this|those|them|up)\b/g, " ")
    .replace(/\b(a |an |some )?(picture|photo|image|pic)s? of\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(a|an) /, "");
}
