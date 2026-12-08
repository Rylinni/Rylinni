import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Config {
  port: number;
  host: string;
  production: boolean;
  /** Passcode that unlocks the app for its owner. */
  passcode: string;
  /** Secret used to sign login and pairing cookies. */
  sessionSecret: string;
  /** Deepgram key; without one Jamie runs with typed lines only. */
  deepgramApiKey: string | null;
  deepgramUrl: string;
  /** Claude key; without one Jamie can only pull up things named outright. */
  anthropicApiKey: string | null;
  /** Claude API address; only changed for tests. */
  anthropicBaseUrl: string;
  model: string;
  /** Model for the quick "was that said to Jamie?" check; defaults to `model`. */
  fastModel: string;
  /** Google Images via serper.dev; without it, images come from Wikipedia and Openverse. */
  serperApiKey: string | null;
  /** Serper's base URL (…/images, …/videos are added); only tests point it elsewhere. */
  serperUrl: string;
  /** Built web app to serve, if present. */
  webDir: string;
}

const DEV_SECRET = "jamie-dev-secret-not-for-production";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const passcode = env.JAMIE_PASSCODE?.trim() || (production ? "" : "jamie");
  const sessionSecret = env.SESSION_SECRET?.trim() || (production ? "" : DEV_SECRET);

  if (!passcode) throw new Error("JAMIE_PASSCODE must be set in production.");
  if (sessionSecret.length < 16) {
    throw new Error("SESSION_SECRET must be set (at least 16 characters) in production.");
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  return {
    port: Number(env.PORT) || 8080,
    host: env.HOST || "0.0.0.0",
    production,
    passcode,
    sessionSecret,
    deepgramApiKey: env.DEEPGRAM_API_KEY?.trim() || null,
    deepgramUrl: env.DEEPGRAM_URL?.trim() || "wss://api.deepgram.com/v1/listen",
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() || null,
    // Deliberately not ANTHROPIC_BASE_URL, which other tools on a machine may set for themselves.
    anthropicBaseUrl: env.JAMIE_ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com",
    model: env.JAMIE_MODEL?.trim() || "claude-opus-5-5",
    fastModel: env.JAMIE_FAST_MODEL?.trim() || env.JAMIE_MODEL?.trim() || "claude-opus-5-5",
    serperApiKey: env.SERPER_API_KEY?.trim() || null,
    serperUrl: (env.JAMIE_SERPER_URL?.trim() || "https://google.serper.dev").replace(/\/(images|videos)?\/?$/, ""),
    // dist/server/index.js -> dist/web
    webDir: env.WEB_DIR || path.resolve(here, "../web"),
  };
}
