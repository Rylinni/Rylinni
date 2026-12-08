import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import type WebSocket from "ws";
import type { ClientMessage, NavCommand, Role, ServerMessage } from "../../shared/protocol.js";
import { MAX_AUDIO_FRAME_BYTES } from "../../shared/protocol.js";
import type { Config } from "./config.js";
import { FailureLimiter } from "./ratelimit.js";
import { RoomRegistry, type Client } from "./rooms.js";
import { GUEST_TTL_MS, OWNER_TTL_MS, safeEqual, signToken, verifyToken } from "./tokens.js";
import { DeepgramTranscriber } from "./transcriber/deepgram.js";
import { ClaudeBrain } from "./jamie/brain.js";
import type { DeskDeps } from "./jamie/desk.js";
import { OpenImages, SerperImages } from "./jamie/images.js";
import { SerperVideos } from "./jamie/videos.js";
import type { TranscriberFactory } from "./transcriber/types.js";

const OWNER_COOKIE = "jamie_owner";
const GUEST_COOKIE = "jamie_guest";
const ROLES: Role[] = ["host", "stage", "remote"];
const MAX_TEXT_FRAME_BYTES = 4096;
const HEARTBEAT_MS = 30_000;

export interface AppDeps {
  /** Override speech-to-text (tests). Defaults to Deepgram when a key is configured. */
  createTranscriber?: TranscriberFactory | null;
  /** Override Jamie's tools (tests). Defaults to Claude and the configured image search. */
  desk?: DeskDeps | null;
  logger?: boolean;
}

interface Auth {
  owner: boolean;
  guestRoom: string | null;
}

export async function buildApp(config: Config, deps: AppDeps = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.logger ?? true,
    trustProxy: true,
    bodyLimit: 16 * 1024,
  });

  const createTranscriber =
    deps.createTranscriber !== undefined
      ? deps.createTranscriber
      : config.deepgramApiKey
        ? (events: Parameters<TranscriberFactory>[0]) =>
            new DeepgramTranscriber({ apiKey: config.deepgramApiKey!, url: config.deepgramUrl }, events)
        : null;

  const desk: DeskDeps | null =
    deps.desk !== undefined
      ? deps.desk
      : {
          brain: config.anthropicApiKey
            ? new ClaudeBrain({
                apiKey: config.anthropicApiKey,
                baseURL: config.anthropicBaseUrl,
                model: config.model,
                fastModel: config.fastModel,
                log: (info, msg) => app.log.info(info, msg),
              })
            : null,
          images: config.serperApiKey ? new SerperImages(config.serperApiKey, `${config.serperUrl}/images`) : new OpenImages(),
          videos: config.serperApiKey ? new SerperVideos(config.serperApiKey, `${config.serperUrl}/videos`) : null,
          // Never log what was said or searched; only timings and counts.
          log: (info, msg) => app.log.info(info, msg),
        };

  const rooms = new RoomRegistry({ createTranscriber, desk });
  const loginLimiter = new FailureLimiter(8, 15 * 60 * 1000);
  const joinLimiter = new FailureLimiter(10, 10 * 60 * 1000);

  await app.register(cookie);
  await app.register(websocket, { options: { maxPayload: MAX_AUDIO_FRAME_BYTES } });

  const cookieOpts = (maxAgeMs: number) => ({
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.production,
    maxAge: Math.floor(maxAgeMs / 1000),
  });

  function auth(req: FastifyRequest): Auth {
    const owner = verifyToken(req.cookies[OWNER_COOKIE], config.sessionSecret);
    const guest = verifyToken(req.cookies[GUEST_COOKIE], config.sessionSecret);
    return {
      owner: owner?.k === "owner",
      guestRoom: guest?.k === "guest" ? guest.room : null,
    };
  }

  function requireOwner(req: FastifyRequest, reply: FastifyReply): boolean {
    if (auth(req).owner) return true;
    reply.code(401).send({ error: "Enter the passcode first." });
    return false;
  }

  // ---- HTTP API -------------------------------------------------------------

  app.get("/healthz", async () => ({ ok: true }));

  app.get("/api/session", async (req) => {
    const a = auth(req);
    const guestRoom = a.guestRoom && rooms.get(a.guestRoom) ? a.guestRoom : null;
    return {
      owner: a.owner,
      guestRoom,
      speechToText: Boolean(createTranscriber),
      research: Boolean(desk?.brain),
      images: desk?.images.name ?? null,
    };
  });

  app.post<{ Body: { passcode?: unknown } }>("/api/login", async (req, reply) => {
    if (loginLimiter.isBlocked(req.ip)) {
      return reply.code(429).send({ error: "Too many tries. Wait a few minutes." });
    }
    const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
    if (!passcode || !safeEqual(passcode, config.passcode)) {
      loginLimiter.fail(req.ip);
      return reply.code(401).send({ error: "That passcode isn't right." });
    }
    loginLimiter.succeed(req.ip);
    const token = signToken({ k: "owner", exp: Date.now() + OWNER_TTL_MS }, config.sessionSecret);
    reply.setCookie(OWNER_COOKIE, token, cookieOpts(OWNER_TTL_MS));
    return { ok: true };
  });

  app.post("/api/logout", async (_req, reply) => {
    reply.clearCookie(OWNER_COOKIE, { path: "/" });
    reply.clearCookie(GUEST_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/rooms", async (req, reply) => {
    if (!requireOwner(req, reply)) return;
    return rooms.list().map((r) => ({
      id: r.id,
      code: r.code,
      createdAt: r.createdAt,
      listening: r.listening,
      screens: r.clients.size,
    }));
  });

  app.post("/api/rooms", async (req, reply) => {
    if (!requireOwner(req, reply)) return;
    const room = rooms.create();
    if (!room) return reply.code(503).send({ error: "Too many sessions are open. End one first." });
    req.log.info({ room: room.id }, "room created");
    return { id: room.id, code: room.code };
  });

  app.get<{ Params: { id: string } }>("/api/rooms/:id", async (req, reply) => {
    const a = auth(req);
    const room = rooms.get(req.params.id);
    if (!room || !(a.owner || a.guestRoom === room.id)) return reply.code(404).send({ error: "Session not found." });
    return { id: room.id, code: room.code };
  });

  app.delete<{ Params: { id: string } }>("/api/rooms/:id", async (req, reply) => {
    if (!requireOwner(req, reply)) return;
    rooms.destroy(req.params.id);
    req.log.info({ room: req.params.id }, "room ended");
    return { ok: true };
  });

  app.post<{ Body: { code?: unknown } }>("/api/join", async (req, reply) => {
    if (joinLimiter.isBlocked(req.ip)) {
      return reply.code(429).send({ error: "Too many tries. Wait a few minutes." });
    }
    const code = typeof req.body?.code === "string" ? req.body.code : "";
    const room = code ? rooms.byCode(code) : undefined;
    if (!room) {
      joinLimiter.fail(req.ip);
      return reply.code(404).send({ error: "No session with that code. Check the code on the main screen." });
    }
    joinLimiter.succeed(req.ip);
    const token = signToken({ k: "guest", room: room.id, exp: Date.now() + GUEST_TTL_MS }, config.sessionSecret);
    reply.setCookie(GUEST_COOKIE, token, cookieOpts(GUEST_TTL_MS));
    return { roomId: room.id };
  });

  // ---- WebSocket ------------------------------------------------------------

  const alive = new WeakMap<WebSocket, boolean>();
  const sockets = new Set<WebSocket>();

  app.get<{ Params: { id: string }; Querystring: { role?: string; label?: string } }>(
    "/ws/:id",
    {
      websocket: true,
      preValidation: async (req, reply) => {
        const a = auth(req);
        const room = rooms.get(req.params.id);
        const role = req.query.role as Role;
        if (!room) return reply.code(404).send({ error: "Session not found." });
        if (!ROLES.includes(role)) return reply.code(400).send({ error: "Unknown role." });
        // Paired screens (joined with a code) may only watch. Everything else needs the passcode.
        const allowed = a.owner || (a.guestRoom === room.id && role === "stage");
        if (!allowed) return reply.code(401).send({ error: "Not allowed." });
      },
    },
    (socket, req) => {
      const room = rooms.get(req.params.id);
      if (!room) {
        socket.close(4404, "Session not found");
        return;
      }
      const role = req.query.role as Role;
      const label = (req.query.label ?? "").slice(0, 40) || defaultLabel(role);

      const client: Client = {
        id: randomBytes(6).toString("base64url"),
        role,
        label,
        send(msg: ServerMessage) {
          if (socket.readyState !== socket.OPEN) return;
          // Don't pile meter updates onto a slow connection.
          if (msg.type === "level" && socket.bufferedAmount > 256 * 1024) return;
          socket.send(JSON.stringify(msg));
        },
        close() {
          socket.close(4000, "Session ended");
        },
      };

      sockets.add(socket);
      alive.set(socket, true);
      socket.on("pong", () => alive.set(socket, true));

      socket.on("message", (data, isBinary) => {
        alive.set(socket, true);
        const buf = toBuffer(data);
        if (isBinary) {
          if (buf.length > 0 && buf.length % 2 === 0) room.audio(client, buf);
          return;
        }
        if (buf.length > MAX_TEXT_FRAME_BYTES) return;
        let msg: ClientMessage;
        try {
          msg = JSON.parse(buf.toString("utf8"));
        } catch {
          return;
        }
        switch (msg?.type) {
          case "listen.start":
            room.startListening(client);
            break;
          case "listen.stop":
            if (client === room.host) room.stopListening();
            break;
          case "say":
            if (typeof msg.text === "string") room.say(client, msg.text);
            break;
          case "screen":
            if (isNavCommand(msg.command)) room.navigate(msg.command);
            break;
          case "video.state":
            if (msg.state === "playing" || msg.state === "paused" || msg.state === "ended") room.videoState(client, msg.state);
            break;
          case "video.error":
            if (typeof msg.id === "string") room.videoError(client, msg.id);
            break;
          case "ping":
            client.send({ type: "pong" });
            break;
        }
      });

      socket.on("close", () => {
        sockets.delete(socket);
        room.leave(client);
      });

      room.join(client);
    },
  );

  const heartbeat = setInterval(() => {
    for (const s of sockets) {
      if (!alive.get(s)) {
        s.terminate();
        continue;
      }
      alive.set(s, false);
      s.ping();
    }
  }, HEARTBEAT_MS);
  const sweeper = setInterval(() => rooms.sweep(), 60_000);

  app.addHook("onClose", async () => {
    clearInterval(heartbeat);
    clearInterval(sweeper);
    rooms.closeAll();
  });

  // ---- Web app --------------------------------------------------------------

  if (existsSync(config.webDir)) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      wildcard: false,
      cacheControl: false,
      setHeaders(reply, filePath) {
        // Hashed build assets never change; everything else should be revalidated.
        const immutable = /[\\/]assets[\\/]/.test(filePath);
        reply.header("cache-control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    // Client-side routes all load the app shell.
    app.setNotFoundHandler((req, reply) => {
      if ((req.method === "GET" || req.method === "HEAD") && !req.url.startsWith("/api/") && !req.url.startsWith("/ws/")) {
        return reply.header("cache-control", "no-cache").sendFile("index.html");
      }
      return reply.code(404).send({ error: "Not found." });
    });
  }

  return app;
}

function isNavCommand(c: unknown): c is NavCommand {
  if (!c || typeof c !== "object") return false;
  const cmd = c as { kind?: unknown; index?: unknown; direction?: unknown };
  switch (cmd.kind) {
    case "select":
      return Number.isInteger(cmd.index) && (cmd.index as number) >= 0 && (cmd.index as number) < 100;
    case "scroll":
      return cmd.direction === "up" || cmd.direction === "down";
    case "next":
    case "previous":
    case "back":
    case "close":
    case "pause":
      return true;
    case "play":
      return cmd.index === undefined || (Number.isInteger(cmd.index) && (cmd.index as number) >= 0 && (cmd.index as number) < 100);
    case "mute":
      return typeof (c as { muted?: unknown }).muted === "boolean";
    case "seek": {
      const { to, by } = c as { to?: unknown; by?: unknown };
      const ok = (n: unknown) => n === undefined || (typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 86_400);
      return ok(to) && ok(by) && (to !== undefined || by !== undefined);
    }
    default:
      return false;
  }
}

function defaultLabel(role: Role): string {
  return role === "host" ? "Mic" : role === "remote" ? "Remote" : "Screen";
}

function toBuffer(data: WebSocket.RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data as ArrayBuffer);
}
