import { useEffect, useRef, useState } from "react";
import type { Card, DeviceInfo, ImageResult, NavCommand, ScreenState } from "../../../shared/protocol";
import { clock, VideoPlayer } from "./VideoPlayer";

type Nav = (command: NavCommand) => void;

/** Who this screen is, for videos: only the room's chosen player plays the sound. */
export interface VideoContext {
  you: string;
  devices: DeviceInfo[];
  /** Reports from this screen's player. */
  onState: (state: "playing" | "paused" | "ended") => void;
  onError: (id: string) => void;
}

/** An image that falls back to a smaller copy, then to a numbered placeholder, if it won't load. */
function Picture({ image, big, className, onLoad }: { image: ImageResult; big?: boolean; className?: string; onLoad?: () => void }) {
  const sources = big ? [image.url, image.thumb] : [image.thumb, image.url];
  const [attempt, setAttempt] = useState(0);
  useEffect(() => setAttempt(0), [image.url]);
  if (attempt >= sources.length) return <div className={`picture-missing ${className ?? ""}`}>Couldn't load</div>;
  return (
    <img
      className={className}
      src={sources[attempt]}
      alt={image.title}
      referrerPolicy="no-referrer"
      loading={big ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      onError={() => setAttempt((a) => a + 1)}
      onLoad={onLoad}
    />
  );
}

function ImageGrid({ card, screen, onNav }: { card: Card; screen: ScreenState; onNav: Nav }) {
  const ref = useRef<HTMLDivElement>(null);
  const body = card.body.kind === "images" ? card.body : null;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTo({ top: screen.scroll * el.clientHeight * 0.75, behavior: "smooth" });
  }, [screen.scroll, card.id]);

  if (!body) return null;
  return (
    <div className="card-images">
      {body.fact && (
        <div className="fact-strip">
          <strong>{body.fact.headline}</strong>
          {body.fact.detail && <span>{body.fact.detail}</span>}
        </div>
      )}
      <div className="grid" ref={ref}>
        {body.images.map((img, i) => (
          <button
            key={`${card.id}-${i}`}
            className="tile"
            onClick={(e) => {
              e.stopPropagation();
              onNav({ kind: "select", index: i });
            }}
          >
            <Picture image={img} />
            <span className="tile-n">{i + 1}</span>
            {img.source && <span className="tile-source">{img.source}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

function ImageViewer({ card, index, onNav }: { card: Card; index: number; onNav: Nav }) {
  const [loaded, setLoaded] = useState<string | null>(null);
  if (card.body.kind !== "images") return null;
  const images = card.body.images;
  const img = images[index];
  if (!img) return null;
  return (
    <div className="viewer">
      <button
        className="viewer-frame"
        onClick={(e) => {
          e.stopPropagation();
          onNav({ kind: "back" });
        }}
      >
        {/* The grid's small copy, already loaded, holds the frame while the full picture comes in. */}
        {loaded !== img.url && img.thumb && img.thumb !== img.url && (
          <img className="viewer-thumb" src={img.thumb} alt="" referrerPolicy="no-referrer" draggable={false} />
        )}
        <Picture key={img.url} image={img} big className="viewer-img" onLoad={() => setLoaded(img.url)} />
      </button>
      <div className="viewer-caption">
        <span className="viewer-count">
          {index + 1} / {images.length}
        </span>
        <span className="viewer-title">{img.title}</span>
        <span className="viewer-source">{img.source}</span>
      </div>
      {index > 0 && (
        <button className="viewer-arrow left" aria-label="Previous" onClick={(e) => (e.stopPropagation(), onNav({ kind: "previous" }))}>
          ‹
        </button>
      )}
      {index < images.length - 1 && (
        <button className="viewer-arrow right" aria-label="Next" onClick={(e) => (e.stopPropagation(), onNav({ kind: "next" }))}>
          ›
        </button>
      )}
    </div>
  );
}

function VideoList({ card, screen, onNav }: { card: Card; screen: ScreenState; onNav: Nav }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTo({ top: screen.scroll * el.clientHeight * 0.75, behavior: "smooth" });
  }, [screen.scroll, card.id]);
  if (card.body.kind !== "videos") return null;
  return (
    <div className="grid video-grid" ref={ref}>
      {card.body.videos.map((v, i) => (
        <button
          key={`${card.id}-${v.id}`}
          className="video-tile"
          onClick={(e) => {
            e.stopPropagation();
            onNav({ kind: "play", index: i });
          }}
        >
          <span className="video-thumb">
            <img src={v.thumb} alt="" referrerPolicy="no-referrer" draggable={false} />
            <span className="tile-n">{i + 1}</span>
            {v.duration !== null && <span className="video-length">{clock(v.duration)}</span>}
          </span>
          <span className="video-title">{v.title}</span>
          <span className="video-meta">{[v.channel, v.published].filter(Boolean).join(" · ")}</span>
        </button>
      ))}
    </div>
  );
}

function VideoView({ card, screen, video: ctx, onNav }: { card: Card; screen: ScreenState; video?: VideoContext; onNav: Nav }) {
  if (card.body.kind !== "videos" || screen.selected === null || !screen.playback) return null;
  const videos = card.body.videos;
  const v = videos[screen.selected];
  if (!v) return null;
  const playback = screen.playback;
  const here = !!ctx && playback.player === ctx.you;
  const playerName = ctx?.devices.find((d) => d.id === playback.player)?.label;
  return (
    <div className="video-view">
      {here ? (
        <VideoPlayer video={v} playback={playback} onState={ctx.onState} onError={ctx.onError} />
      ) : (
        // Another screen plays the sound; this one shows what's on.
        <button className="video-poster" onClick={(e) => (e.stopPropagation(), onNav(playback.playing ? { kind: "pause" } : { kind: "play" }))}>
          <img src={v.thumb} alt="" referrerPolicy="no-referrer" draggable={false} />
          <span className="video-poster-state">
            {playback.playing ? "▶ Playing" : "❚❚ Paused"}
            {playerName ? ` on ${playerName}` : ""}
          </span>
        </button>
      )}
      <div className="viewer-caption video-caption">
        <span className="viewer-count">
          {screen.selected + 1} / {videos.length}
        </span>
        <span className="viewer-title">{v.title}</span>
        <span className="viewer-source">
          {[v.channel, v.published, v.duration !== null ? clock(v.duration) : ""].filter(Boolean).join(" · ")}
          {playback.muted ? " · muted" : ""}
        </span>
      </div>
    </div>
  );
}

function FactView({ card }: { card: Card }) {
  if (card.body.kind !== "fact") return null;
  const { headline, detail, image } = card.body;
  return (
    <div className={`fact ${image ? "with-image" : ""}`}>
      <div className="fact-text">
        {/* While the answer is being looked up, the topic stands in as the headline. */}
        {card.topic && headline && <div className="fact-topic">{card.topic}</div>}
        <div className="fact-headline">{headline || card.topic}</div>
        {detail && <p className="fact-detail">{detail}</p>}
      </div>
      {image && (
        <div className="fact-image">
          <Picture image={image} big />
        </div>
      )}
    </div>
  );
}

function Pending({ card }: { card: Card }) {
  return (
    <div className="pending">
      <div className="pending-dots" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <h2>{card.body.kind === "pending" && card.body.listening ? "Listening…" : card.topic ? `Pulling up ${card.topic}…` : "Pulling that up…"}</h2>
    </div>
  );
}

/** The main area of the stage when something's on screen. */
export function CardView({ screen, onNav, video }: { screen: ScreenState; onNav: Nav; video?: VideoContext }) {
  const card = screen.card;
  if (!card) return null;
  switch (card.body.kind) {
    case "pending":
      return <Pending card={card} />;
    case "images":
      return screen.selected !== null ? (
        <ImageViewer card={card} index={screen.selected} onNav={onNav} />
      ) : (
        <ImageGrid card={card} screen={screen} onNav={onNav} />
      );
    case "fact":
      return <FactView card={card} />;
    case "videos":
      return screen.selected !== null && screen.playback ? (
        <VideoView card={card} screen={screen} video={video} onNav={onNav} />
      ) : (
        <VideoList card={card} screen={screen} onNav={onNav} />
      );
    case "note":
      return <div className="note">{card.line}</div>;
  }
}

/** Jamie's line and sources, along the bottom of the stage. */
export function JamieLine({ card }: { card: Card }) {
  if (!card.line || card.body.kind === "note") return null;
  return (
    <div className="jamie-line" data-status={card.status}>
      <div className="jamie-label">
        <span className="onair" data-live />
        JAMIE
      </div>
      <p>{card.line}</p>
      {card.sources.length > 0 && (
        <div className="jamie-sources">
          {card.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              {sourceLabel(s.url, s.title)}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function sourceLabel(url: string, title: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return title && title !== host && title.length <= 48 ? `${host} · ${title}` : host;
  } catch {
    return title;
  }
}
