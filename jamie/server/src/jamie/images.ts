import type { ImageResult } from "../../../shared/protocol.js";

export interface ImageSearch {
  /** "google" when results come from Google Images; "open" for Wikipedia + Openverse. */
  readonly name: "google" | "open";
  search(query: string, signal?: AbortSignal): Promise<ImageResult[]>;
}

const USER_AGENT = "Jamie/0.1 (personal conversation assistant)";
const TIMEOUT_MS = 6000;

export function withTimeout(signal?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, t]) : t;
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const isHttps = (u: unknown): u is string => typeof u === "string" && u.startsWith("https://");

function dedupe(images: ImageResult[]): ImageResult[] {
  const seen = new Set<string>();
  return images.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true)));
}

/** Google Images results through serper.dev. */
export class SerperImages implements ImageSearch {
  readonly name = "google" as const;
  constructor(
    private readonly apiKey: string,
    private readonly endpoint = "https://google.serper.dev/images",
  ) {}

  async search(query: string, signal?: AbortSignal): Promise<ImageResult[]> {
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: { "X-API-KEY": this.apiKey, "content-type": "application/json" },
      body: JSON.stringify({ q: query, num: 30 }),
      signal: withTimeout(signal),
    });
    if (!res.ok) throw new Error(`Image search failed (HTTP ${res.status})`);
    const data = (await res.json()) as {
      images?: {
        title?: string;
        imageUrl?: string;
        imageWidth?: number;
        imageHeight?: number;
        thumbnailUrl?: string;
        link?: string;
        domain?: string;
        source?: string;
      }[];
    };
    const out: ImageResult[] = [];
    for (const i of data.images ?? []) {
      const thumb = isHttps(i.thumbnailUrl) ? i.thumbnailUrl : isHttps(i.imageUrl) ? i.imageUrl : null;
      if (!thumb) continue;
      // Plain-http originals can't be shown on an https page; the thumbnail stands in.
      const url = isHttps(i.imageUrl) ? i.imageUrl : thumb;
      out.push({
        url,
        thumb,
        title: i.title ?? "",
        pageUrl: i.link ?? url,
        source: i.domain || (i.link ? domainOf(i.link) : "") || i.source || "",
        width: i.imageWidth,
        height: i.imageHeight,
      });
    }
    return dedupe(out);
  }
}

/** Resizes a Wikimedia thumbnail URL to one of its standard widths. */
export function wikimediaSized(url: string, width: number): string {
  return /\/thumb\//.test(url) ? url.replace(/\/\d+px-([^/]+)$/, `/${width}px-$1`) : url;
}

/**
 * No-key fallback: lead images of the best-matching Wikipedia articles (usually the
 * canonical picture of a thing), then openly licensed images from Openverse.
 */
export class OpenImages implements ImageSearch {
  readonly name = "open" as const;
  constructor(
    private readonly wikipedia = "https://en.wikipedia.org/w/rest.php/v1/search/page",
    private readonly openverse = "https://api.openverse.org/v1/images/",
  ) {}

  async search(query: string, signal?: AbortSignal): Promise<ImageResult[]> {
    const [wiki, open] = await Promise.allSettled([this.fromWikipedia(query, signal), this.fromOpenverse(query, signal)]);
    const results = [
      ...(wiki.status === "fulfilled" ? wiki.value : []),
      ...(open.status === "fulfilled" ? open.value : []),
    ];
    if (!results.length && wiki.status === "rejected" && open.status === "rejected") {
      throw new Error("Image search is unavailable right now");
    }
    return dedupe(results);
  }

  private async fromWikipedia(query: string, signal?: AbortSignal): Promise<ImageResult[]> {
    const url = `${this.wikipedia}?${new URLSearchParams({ q: query, limit: "6" })}`;
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: withTimeout(signal) });
    if (!res.ok) throw new Error(`Wikipedia search failed (HTTP ${res.status})`);
    const data = (await res.json()) as {
      pages?: { key: string; title: string; description?: string | null; thumbnail?: { url?: string; width?: number; height?: number } | null }[];
    };
    const out: ImageResult[] = [];
    for (const p of data.pages ?? []) {
      const raw = p.thumbnail?.url;
      if (!raw) continue;
      const base = raw.startsWith("//") ? `https:${raw}` : raw;
      if (!isHttps(base)) continue;
      out.push({
        url: wikimediaSized(base, 1280),
        thumb: wikimediaSized(base, 500),
        title: p.description ? `${p.title}: ${p.description}` : p.title,
        pageUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.key)}`,
        source: "wikipedia.org",
      });
    }
    return out;
  }

  private async fromOpenverse(query: string, signal?: AbortSignal): Promise<ImageResult[]> {
    const url = `${this.openverse}?${new URLSearchParams({ q: query, page_size: "20", mature: "false" })}`;
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: withTimeout(signal) });
    if (!res.ok) throw new Error(`Openverse search failed (HTTP ${res.status})`);
    const data = (await res.json()) as {
      results?: { url?: string; thumbnail?: string; title?: string; foreign_landing_url?: string; width?: number; height?: number }[];
    };
    const out: ImageResult[] = [];
    for (const r of data.results ?? []) {
      const thumb = isHttps(r.thumbnail) ? r.thumbnail : isHttps(r.url) ? r.url : null;
      if (!thumb) continue;
      const page = r.foreign_landing_url ?? r.url ?? thumb;
      out.push({
        url: isHttps(r.url) ? r.url : thumb,
        thumb,
        title: r.title ?? "",
        pageUrl: page,
        source: domainOf(page),
        width: r.width,
        height: r.height,
      });
    }
    return out;
  }
}
