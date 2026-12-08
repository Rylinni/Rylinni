import type { VideoResult } from "../../../shared/protocol.js";
import { withTimeout } from "./images.js";

export interface VideoSearch {
  search(query: string, signal?: AbortSignal): Promise<VideoResult[]>;
}

/** The video id from a YouTube link (watch, youtu.be, shorts, embed), or null. */
export function youtubeId(link: string): string | null {
  try {
    const url = new URL(link);
    const host = url.hostname.replace(/^(www|m|music)\./, "");
    let id: string | null = null;
    if (host === "youtube.com") {
      id = url.searchParams.get("v") ?? url.pathname.match(/^\/(?:shorts|embed|live)\/([^/?#]+)/)?.[1] ?? null;
    } else if (host === "youtu.be") {
      id = url.pathname.slice(1).split("/")[0] || null;
    }
    return id && /^[\w-]{6,20}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** "59:30" → 3570, "1:59:28" → 7168. */
export function parseDuration(text: string | undefined): number | null {
  if (!text || !/^\d{1,3}(:\d{2}){1,2}$/.test(text.trim())) return null;
  return text
    .trim()
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);
}

/** YouTube results through serper.dev's video search (Google Videos). Only YouTube, so they can play on screen. */
export class SerperVideos implements VideoSearch {
  constructor(
    private readonly apiKey: string,
    private readonly endpoint = "https://google.serper.dev/videos",
  ) {}

  async search(query: string, signal?: AbortSignal): Promise<VideoResult[]> {
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: { "X-API-KEY": this.apiKey, "content-type": "application/json" },
      body: JSON.stringify({ q: query, num: 20 }),
      signal: withTimeout(signal),
    });
    if (!res.ok) throw new Error(`Video search failed (HTTP ${res.status})`);
    const data = (await res.json()) as {
      videos?: { title?: string; link?: string; channel?: string; duration?: string; date?: string }[];
    };
    const seen = new Set<string>();
    const out: VideoResult[] = [];
    for (const v of data.videos ?? []) {
      const id = v.link ? youtubeId(v.link) : null;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        title: v.title ?? "",
        channel: v.channel ?? "",
        duration: parseDuration(v.duration),
        published: v.date ?? "",
        // YouTube's own thumbnail: always https and always there, unlike the search engine's copy.
        thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${id}`,
      });
      if (out.length === 12) break;
    }
    return out;
  }
}
