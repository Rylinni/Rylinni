import { useEffect, useRef, useState } from "react";
import type { Playback, VideoResult } from "../../../shared/protocol";

/* The parts of YouTube's IFrame Player API used here. */
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  mute(): void;
  unMute(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  destroy(): void;
}
interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      width?: string;
      height?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PLAYING = 1;
const PAUSED = 2;
const ENDED = 0;

let api: Promise<YTNamespace> | null = null;
function loadYouTube(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  api ??= new Promise((resolve) => {
    const before = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      before?.();
      resolve(window.YT!);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    document.head.appendChild(script);
  });
  return api;
}

/** 3570 → "59:30", 7168 → "1:59:28". */
export function clock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "";
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

interface Props {
  video: VideoResult;
  playback: Playback;
  onState: (state: "playing" | "paused" | "ended") => void;
  onError: (id: string) => void;
}

/**
 * Plays a YouTube video and follows the room's play state: play, pause, sound and jumps come
 * from voice and taps on any screen. Reports back when it pauses or ends by itself.
 */
export function VideoPlayer({ video, playback, onState, onError }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const ready = useRef(false);
  const latest = useRef({ playback, onState, onError });
  latest.current = { playback, onState, onError };
  const appliedSeek = useRef(playback.seek.seq);
  const [time, setTime] = useState({ at: 0, length: video.duration ?? 0 });
  const [stuck, setStuck] = useState(false);

  // One player per video.
  useEffect(() => {
    let cancelled = false;
    ready.current = false;
    appliedSeek.current = latest.current.playback.seek.seq;
    setTime({ at: 0, length: video.duration ?? 0 });
    void loadYouTube().then((YT) => {
      if (cancelled || !host.current) return;
      const mount = document.createElement("div");
      host.current.replaceChildren(mount);
      player.current = new YT.Player(mount, {
        videoId: video.id,
        width: "100%",
        height: "100%",
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, controls: 1, origin: location.origin },
        events: {
          onReady: () => {
            ready.current = true;
            const p = player.current!;
            const { playback: pb } = latest.current;
            if (pb.muted) p.mute();
            else p.unMute();
            if (pb.playing) p.playVideo();
            else p.pauseVideo();
          },
          onStateChange: (e) => {
            if (e.data === PLAYING) {
              setStuck(false);
              latest.current.onState("playing");
            } else if (e.data === PAUSED) latest.current.onState("paused");
            else if (e.data === ENDED) latest.current.onState("ended");
          },
          // 2: bad id, 5: can't play in this player, 100: gone, 101/150: owner doesn't allow embedding.
          onError: () => latest.current.onError(video.id),
        },
      });
    });
    return () => {
      cancelled = true;
      ready.current = false;
      player.current?.destroy();
      player.current = null;
    };
  }, [video.id, video.duration]);

  // Play / pause from the room.
  useEffect(() => {
    const p = player.current;
    if (!p || !ready.current) return;
    const state = p.getPlayerState();
    if (playback.playing && state !== PLAYING) p.playVideo();
    if (!playback.playing && state === PLAYING) p.pauseVideo();
  }, [playback.playing]);

  useEffect(() => {
    const p = player.current;
    if (!p || !ready.current) return;
    if (playback.muted) p.mute();
    else p.unMute();
  }, [playback.muted]);

  // Jumps: each new seq is applied once.
  useEffect(() => {
    const p = player.current;
    if (!p || !ready.current || playback.seek.seq === appliedSeek.current) return;
    appliedSeek.current = playback.seek.seq;
    const { to, by } = playback.seek;
    const target = to ?? p.getCurrentTime() + (by ?? 0);
    const length = p.getDuration();
    p.seekTo(Math.max(0, length ? Math.min(target, length - 1) : target), true);
    if (playback.playing) p.playVideo();
  }, [playback.seek, playback.playing]);

  // Time for the bar; and notice when the browser won't start it without a tap (iPhone, sometimes).
  const notStarting = useRef(0);
  useEffect(() => {
    const t = window.setInterval(() => {
      const p = player.current;
      if (!p || !ready.current) return;
      setTime({ at: p.getCurrentTime() || 0, length: p.getDuration() || video.duration || 0 });
      const state = p.getPlayerState();
      const waiting = latest.current.playback.playing && state !== PLAYING && state !== 3; /* 3: buffering */
      notStarting.current = waiting ? notStarting.current + 1 : 0;
      setStuck(notStarting.current >= 4);
    }, 500);
    return () => window.clearInterval(t);
  }, [video.duration]);

  return (
    <div className="video-player">
      <div className="video-frame" ref={host} />
      {stuck && <div className="video-tap">Tap the video to start it</div>}
      <div className="video-bar">
        <div className="video-progress" aria-hidden>
          <i style={{ width: time.length ? `${Math.min(100, (time.at / time.length) * 100)}%` : "0%" }} />
        </div>
        <span className="video-time">
          {clock(time.at)} / {clock(time.length) || "–"}
        </span>
      </div>
    </div>
  );
}
