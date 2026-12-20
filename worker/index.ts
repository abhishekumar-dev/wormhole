import { peerPublicKeySchema } from "../types/events";
import { RoomDurableObject } from "./durable-objects/RoomDurableObject";

export { RoomDurableObject };

type RoomAccess = { capability_hash: string; expires_at: number };
type ParticipantAccess = { capability_hash: string; room_expires_at: number };
type PeerKeyRow = { participant_id: string; public_jwk: string; updated_at: number };

const encoder = new TextEncoder();

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function roomStub(env: Env, roomId: string): DurableObjectStub {
  return env.ROOMS.get(env.ROOMS.idFromName(roomId));
}

function withCors(response: Response, origin: string | null): Response {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin || "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Access-Control-Max-Age", "86400");
  headers.append("Vary", "Origin");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function createRoom(env: Env): Promise<Response> {
  const roomId = randomId();
  const createdAt = Date.now();
  const expiresAt = createdAt + Math.max(3600, Number(env.ROOM_TTL_SECONDS) || 86400) * 1000;

  await env.DB.prepare(
    "INSERT INTO rooms (room_id, capability_hash, created_at, expires_at) VALUES (?, ?, ?, ?)",
  ).bind(roomId, await digest(roomId), createdAt, expiresAt).run();

  const initialized = await roomStub(env, roomId).fetch("https://room.internal/_internal/initialize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomId, createdAt, expiresAt }),
  });
  if (!initialized.ok) {
    await env.DB.prepare("DELETE FROM rooms WHERE room_id = ?").bind(roomId).run();
    return json({ error: "Could not create room" }, 500);
  }

  return json({ roomId, expiresAt });
}

async function joinRoom(request: Request, env: Env, roomId: string): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { name?: string } | null;
  if (!body || typeof body.name !== "string") return json({ error: "Invalid join request" }, 400);
  const name = body.name.trim().slice(0, 40);
  if (!name) return json({ error: "Enter a display name" }, 400);

  const room = await env.DB.prepare(
    "SELECT capability_hash, expires_at FROM rooms WHERE room_id = ?",
  ).bind(roomId).first<RoomAccess>();
  if (!room || room.expires_at <= Date.now()) return json({ error: "This room has expired or does not exist" }, 410);
  if ((await digest(roomId)) !== room.capability_hash) {
    return json({ error: "Invalid room code" }, 403);
  }

  const participantId = randomId();
  const participantCapability = randomToken();
  await env.DB.prepare(
    "INSERT INTO participants (participant_id, room_id, name, capability_hash, joined_at) VALUES (?, ?, ?, ?, ?)",
  ).bind(participantId, roomId, name, await digest(participantCapability), Date.now()).run();

  const joined = await roomStub(env, roomId).fetch("https://room.internal/_internal/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ participantId, name, capabilityHash: await digest(participantCapability) }),
  });
  if (!joined.ok) {
    await env.DB.prepare("DELETE FROM participants WHERE participant_id = ?").bind(participantId).run();
    return new Response(joined.body, { status: joined.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  const result = (await joined.json()) as Record<string, unknown>;
  return json({ ...result, participantCapability });
}

async function authorizeParticipant(
  request: Request,
  env: Env,
  roomId: string,
  participantId: string,
  queryCapability?: string | null,
): Promise<{ capability: string } | Response> {
  const header = request.headers.get("Authorization");
  const capability = queryCapability ?? (header?.startsWith("Bearer ") ? header.slice(7) : null);
  if (!capability) return json({ error: "Participant capability required" }, 401);

  const participant = await env.DB.prepare(
    `SELECT p.capability_hash, r.expires_at AS room_expires_at
     FROM participants p JOIN rooms r ON r.room_id = p.room_id
     WHERE p.participant_id = ? AND p.room_id = ?`,
  ).bind(participantId, roomId).first<ParticipantAccess>();
  if (!participant || participant.room_expires_at <= Date.now()) {
    return json({ error: "Invalid participant" }, 403);
  }
  if ((await digest(capability)) !== participant.capability_hash) {
    return json({ error: "Invalid participant capability" }, 403);
  }
  return { capability };
}

async function exchangePeerKey(request: Request, env: Env, roomId: string): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const participantId = url.searchParams.get("participantId") ?? "";
    const authorization = await authorizeParticipant(request, env, roomId, participantId);
    if (authorization instanceof Response) return authorization;
    const rows = await env.DB.prepare(
      `SELECT participant_id, public_jwk, updated_at FROM peer_public_keys
       WHERE room_id = ? AND participant_id != ? ORDER BY updated_at DESC`,
    ).bind(roomId, participantId).all<PeerKeyRow>();
    return json({ keys: rows.results.map((row) => ({
      participantId: row.participant_id,
      publicKey: JSON.parse(row.public_jwk),
      updatedAt: row.updated_at,
    })) });
  }

  const body = (await request.json().catch(() => null)) as { participantId?: string; publicKey?: unknown } | null;
  if (!body?.participantId) return json({ error: "Participant ID is required" }, 400);
  const parsedKey = peerPublicKeySchema.safeParse(body.publicKey);
  if (!parsedKey.success) return json({ error: "A P-256 public encryption key is required" }, 400);
  const authorization = await authorizeParticipant(request, env, roomId, body.participantId);
  if (authorization instanceof Response) return authorization;

  await env.DB.prepare(
    `INSERT INTO peer_public_keys (room_id, participant_id, public_jwk, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(room_id, participant_id) DO UPDATE SET public_jwk = excluded.public_jwk, updated_at = excluded.updated_at`,
  ).bind(roomId, body.participantId, JSON.stringify(parsedKey.data), Date.now()).run();
  await roomStub(env, roomId).fetch("https://room.internal/_internal/key-updated", { method: "POST" });
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === "/api/rooms") return createRoom(env);

  const roomMatch = url.pathname.match(/^\/api\/rooms\/([a-f0-9]{32})(?:\/(join|ws|keys))?$/);
  if (!roomMatch) {
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true });
    return json({ error: "Not found" }, 404);
  }

  const roomId = roomMatch[1];
  const action = roomMatch[2];
  if (action === "join" && request.method === "POST") return joinRoom(request, env, roomId);

  if (action === "ws" && request.method === "GET" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
    const origin = request.headers.get("Origin");
    if (origin && env.ALLOWED_ORIGIN !== "*" && origin !== env.ALLOWED_ORIGIN) {
      return json({ error: "Origin not allowed" }, 403);
    }
    const participantId = url.searchParams.get("participantId") ?? "";
    const capability = url.searchParams.get("capability");
    if (!participantId || !capability) return json({ error: "Participant credentials required" }, 401);
    const target = new URL("https://room.internal/ws");
    target.searchParams.set("participantId", participantId);
    target.searchParams.set("capability", capability);
    return roomStub(env, roomId).fetch(new Request(target, request));
  }

  if (action === "keys" && (request.method === "GET" || request.method === "POST")) {
    return exchangePeerKey(request, env, roomId);
  }
  return json({ error: "Not found" }, 404);
}

const worker = {
  fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return Promise.resolve(withCors(new Response(null, { status: 204 }), request.headers.get("Origin")));
    }
    return route(request, env).then((response) => withCors(response, request.headers.get("Origin")));
  },
};

export default worker;
