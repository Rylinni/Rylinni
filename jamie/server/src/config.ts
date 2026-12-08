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
    // dist/server/index.js -> dist/web
    webDir: env.WEB_DIR || path.resolve(here, "../web"),
  };
}
