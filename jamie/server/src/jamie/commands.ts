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
  /** The screen is showing videos (the list, or one open). */
  showingVideos?: boolean;
  /** A video is playing: what's heard may be the video, so only short or named commands count. */
  videoPlaying?: boolean;
  /** Jamie was just spoken to or put something up: follow-ups count without the name. */
  engaged?: boolean;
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
const AMOUNTS: Record<string, number> = {
  ...NUMBERS, a: 1, an: 1, couple: 2, few: 3, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty five": 45, fifty: 50,
  sixty: 60, ninety: 90, half: 0.5,
};
const AMOUNT = "(\\d+|a couple|a few|forty five|half a|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety)";

/** "30 seconds", "a minute", "two minutes", "half a minute" → seconds. */
function duration(amount: string, unit: string): number {
  const key = amount.replace(/^a (couple|few)$/, "$1").replace(/^half a$/, "half");
  const n = /^\d+$/.test(key) ? Number(key) : (AMOUNTS[key] ?? 1);
  return Math.round(n * (unit.startsWith("min") ? 60 : 1));
}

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

/** Play, pause, sound and jumps, when videos are on screen. */
function detectVideo(t: string): NavCommand | null {
  const ord = t.match(/\b(?:the )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d{1,2}(?:st|nd|rd|th))\b(?: (?:one|video|clip))?/);
  const num = t.match(/\b(?:number|video|clip) (one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/);
  const n = ord ? ORDINALS[ord[1]] : num ? (NUMBERS[num[1]] ?? Number(num[1])) : undefined;
  if (/\b(play|watch|put on|start)\b/.test(t) && n) return { kind: "play", index: n - 1 };
  if (/\b(start (it )?over|from the (beginning|top|start)|restart|play it again|replay|again from the top)\b/.test(t)) return { kind: "seek", to: 0 };
  const at = t.match(/\b(?:skip|jump|go|fast forward|move) to (?:(\d+) (\d{2})|(?:the )?(\d+|[a-z ]+?) minutes?(?: (?:and )?(\d+) seconds?)?(?: mark)?)\b/);
  if (at) {
    if (at[1]) return { kind: "seek", to: Number(at[1]) * 60 + Number(at[2]) };
    const mins = /^\d+$/.test(at[3]) ? Number(at[3]) : AMOUNTS[at[3].trim()];
    if (mins !== undefined) return { kind: "seek", to: Math.round(mins * 60) + Number(at[4] ?? 0) };
  }
  const fwd = t.match(new RegExp(`\\b(?:skip|jump|go|fast forward|move|forward)(?: ahead| forward)?(?: by)? ${AMOUNT} (seconds?|secs?|minutes?|mins?)\\b`));
  if (fwd && !/\bback\b/.test(t)) return { kind: "seek", by: duration(fwd[1], fwd[2]) };
  const back = t.match(new RegExp(`\\b(?:go back|back up|rewind|skip back|jump back)(?: by)? ${AMOUNT} (seconds?|secs?|minutes?|mins?)\\b`));
  if (back) return { kind: "seek", by: -duration(back[1], back[2]) };
  if (/\b(skip ahead|fast forward|skip forward|jump ahead)\b/.test(t)) return { kind: "seek", by: 30 };
  if (/\b(rewind|back up a (bit|little)|skip back)\b/.test(t)) return { kind: "seek", by: -15 };
  if (/\bunmute\b|\bsound (back )?on\b|\bturn (the sound|it) back on\b/.test(t)) return { kind: "mute", muted: false };
  if (/\bmute\b|\bsound off\b|\bkill the sound\b/.test(t)) return { kind: "mute", muted: true };
  if (/\b(pause|stop)( it| that| this| the video| the clip| there| for a (sec|second|minute))?\b|\bhold (on|up)\b/.test(t) && !/\b(stop it from|stop talking)\b/.test(t)) {
    return { kind: "pause" };
  }
  if (/\b(play|resume|unpause|keep (playing|going)|continue|start)( it| that| this| the video| the clip| playing)?\b/.test(t)) return { kind: "play" };
  if (/\b(other|more) (videos|ones|results|clips)\b|\bthe list\b/.test(t)) return { kind: "back" };
  return null;
}

function detectNav(t: string, ctx: DetectContext): NavCommand | null {
  if (/\b(close|clear|hide|kill) (it|that|this|the screen|the picture|the pictures|that out)\b|\b(take|get) (it|that|this) (down|off)\b|\bclear (the )?screen\b|^(close|clear)( it)?$/.test(t)) {
    return { kind: "close" };
  }
  if (ctx.showingVideos) {
    const video = detectVideo(t);
    if (video) return video;
  }
  if (/\b(scroll|go|move|keep going) down\b|\bkeep (scrolling|going)\b|^scroll$|\bdown a (bit|little)\b|\bscroll more\b/.test(t)) {
    return { kind: "scroll", direction: "down" };
  }
  if (/\b(scroll|go|move) (back )?up\b|\bup a (bit|little)\b/.test(t)) {
    return { kind: "scroll", direction: "up" };
  }
  if (ctx.showingImages || ctx.showingVideos) {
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
  // "Jamie, show us the ...", "Jamie, find the ...", "Jamie, what's the ...", "Jamie, play ..."
  if (named && /\b(jamie|jaime|jamey|jaimie) (now |so |and |ok |okay |then |hey |also |oh )*(can you |could you |would you |will you |please )?(show|find|pull|look|google|search|get|check|bring|play|put on|watch|what|whats|who|whos|how|hows|when|where|wheres|is|was|did|does)\b/.test(t)) {
    return true;
  }
  // "Play that video", "find a clip of ..."
  if ((named || short) && /\b(play|put on|watch) (me |us )?(that|the|a|this|some)? ?(video|clip|song|trailer|music video)\b/.test(t)) return true;
  return false;
}

export function detectCommand(utterance: string, ctx: DetectContext): Detected | null {
  const t = normalize(utterance);
  if (!t) return null;
  const said = NAME.test(t);
  // Right after talking with Jamie, a follow-up needs no name, unless a playing video could be the one talking.
  const named = said || (!!ctx.engaged && !ctx.videoPlaying);
  // Navigation must be short ("scroll down", "Jamie, the third one") so passing remarks don't move the screen.
  // While a video plays, an unnamed command must be shorter still: the video itself is talking.
  const shortEnough = said ? contentWords(t) <= 8 : wordCount(t) <= (ctx.videoPlaying ? 4 : ctx.engaged ? 7 : 5);
  if (ctx.screenActive && shortEnough) {
    const command = detectNav(t, ctx);
    if (command) return { kind: "nav", command };
  }
  if (ctx.videoPlaying && !said) return null;
  // An engaged follow-up reads as if it started with "Jamie": "now show me...", "what about...".
  if (detectPullUp(named && !said ? `jamie ${t}` : t, named, wordCount(t) <= 6)) return { kind: "pull_up" };
  return null;
}

export function mentionsName(utterance: string): boolean {
  return NAME.test(normalize(utterance));
}

/**
 * Could this be a request to Jamie? Questions and asks ("can you show us...", "how old is he?",
 * "play the one from the concert"). Only these get the "was that for Jamie?" check; small talk never does.
 */
export function looksAddressable(utterance: string): boolean {
  const t = normalize(utterance);
  if (wordCount(t) < 2 || wordCount(t) > 40) return false;
  return (
    /\?\s*$/.test(utterance.trim()) ||
    /^(so |ok |okay |hey |and |wait |um |uh )*(can you|could you|would you|will you|show|find|pull|look up|google|search|play|put on|bring up|get|check|tell me|tell us|what|whats|who|whos|how|hows|when|where|wheres|which|is|was|are|were|did|does|do)\b/.test(t)
  );
}

/**
 * Does a request sound finished? Speech-to-text ends sentences with punctuation; one that trails off on
 * "from", "the", "of"... is still coming, whatever the punctuation says.
 */
export function soundsFinished(request: string): boolean {
  const text = request.trim();
  if (!/[.?!]$/.test(text)) return false;
  const last = normalize(text).split(" ").at(-1) ?? "";
  return !/^(the|a|an|of|from|for|to|with|about|and|or|that|this|those|his|her|their|my|our|your|by|at|in|on|like|uh|um|where|when|who|which)$/.test(last);
}

/** Strips the request words, leaving the subject if one was named ("Jamie, pull up the Eiffel Tower" → "the Eiffel Tower"). */
export function explicitSubject(utterance: string): string {
  return normalize(utterance)
    .replace(NAME, " ")
    .replace(/\b(hey|ok|okay|yo|um|uh|please|can you|could you|would you|real quick|for me|for us|on the screen|on screen)\b/g, " ")
    .replace(/\b(pull|bring|look|google|search for|search|show|find|get|play|put on|watch) (me |us )?(up )?/g, " ")
    .replace(/\b(the |a |some )?(videos?|clips?|music video|trailer) (of|from|for|about|with)\b/g, " ")
    .replace(/\b(the |a |some )?(videos?|clips?)$/g, " ")
    .replace(/\b(that|it|this|those|them|up)\b/g, " ")
    .replace(/\b(a |an |some )?(picture|photo|image|pic)s? of\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(a|an) /, "");
}
