import { DurableObject } from "cloudflare:workers";
import { clientRoomEventSchema, type OnlineParticipant, type SelectedFile, type SharedFile } from "../../types/events";

type RoomRecord = {
  room_id: string;
  created_at: number;
  expires_at: number;
  expired: number;
};

type SocketAttachment = {
  participantId: string;
  name: string;
  selectedFile: SelectedFile | null;
};

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export class RoomDurableObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        room_id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        expired INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS participants (
        participant_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        capability_hash TEXT NOT NULL DEFAULT '',
        joined_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS seen_events (
        event_id TEXT PRIMARY KEY,
        seen_at INTEGER NOT NULL
      );
    `);
    this.hasCapabilityHashColumn = this.ctx.storage.sql
      .exec<{ name: string }>("PRAGMA table_info(participants)")
      .toArray()
      .some((column) => column.name === "capability_hash");
    if (!this.hasCapabilityHashColumn) {
      this.ctx.storage.sql.exec("ALTER TABLE participants ADD COLUMN capability_hash TEXT NOT NULL DEFAULT ''");
    }
  }

  private readonly hasCapabilityHashColumn: boolean;

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/_internal/initialize" && request.method === "POST") {
      return this.initialize(request);
    }
    if (url.pathname === "/_internal/join" && request.method === "POST") {
      return this.join(request);
    }
    if (url.pathname === "/_internal/key-updated" && request.method === "POST") {
      this.broadcast({ type: "peer:keys-updated" });
      return json({ ok: true });
    }
    if (url.pathname === "/ws" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      return this.handleWebSocket(request);
    }

    return json({ error: "Not found" }, 404);
  }

  private async initialize(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as {
      roomId?: string;
      createdAt?: number;
      expiresAt?: number;
    } | null;

    if (!body?.roomId || !body.createdAt || !body.expiresAt) {
      return json({ error: "Invalid room initialization" }, 400);
    }

    const existing = this.ctx.storage.sql
      .exec<RoomRecord>("SELECT * FROM rooms LIMIT 1")
      .toArray()[0];
    if (existing && existing.room_id !== body.roomId) {
      return json({ error: "Room instance already initialized" }, 409);
    }

    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO rooms (room_id, created_at, expires_at, expired)
       VALUES (?, ?, ?, 0)`,
      body.roomId,
      body.createdAt,
      body.expiresAt,
    );
    await this.ctx.storage.setAlarm(body.expiresAt);
    return json({ roomId: body.roomId, expiresAt: body.expiresAt });
  }

  private async join(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as {
      participantId?: string;
      name?: string;
      capabilityHash?: string;
    } | null;
    if (!body?.participantId || !body.name || !body.capabilityHash) {
      return json({ error: "Participant ID and name are required" }, 400);
    }

    const room = this.getRoom();
    if (!room || room.expired || room.expires_at <= Date.now()) {
      return json({ error: "This room has expired" }, 410);
    }
    const name = body.name.trim().slice(0, 40);
    if (!name || !/^[a-zA-Z0-9_-]{8,64}$/.test(body.participantId)) {
      return json({ error: "Invalid participant details" }, 400);
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO participants (participant_id, name, capability_hash, joined_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(participant_id) DO UPDATE SET name = excluded.name, capability_hash = excluded.capability_hash`,
      body.participantId,
      name,
      body.capabilityHash,
      Date.now(),
    );

    return json({
      participantId: body.participantId,
      name,
      room: { roomId: room.room_id, expiresAt: room.expires_at },
    });
  }

  private async handleWebSocket(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const participantId = url.searchParams.get("participantId") ?? "";
    const capability = url.searchParams.get("capability") ?? "";
    const room = this.getRoom();
    if (!room || room.expired || room.expires_at <= Date.now()) {
      return json({ error: "This room has expired" }, 410);
    }
    if (!participantId) return json({ error: "Participant ID required" }, 401);

    const participant = this.ctx.storage.sql
      .exec<{ participant_id: string; name: string; capability_hash: string }>(
        "SELECT participant_id, name, capability_hash FROM participants WHERE participant_id = ?",
        participantId,
      )
      .toArray()[0];
    if (!participant || !capability || (await this.digest(capability)) !== participant.capability_hash) {
      return json({ error: "Invalid participant credentials" }, 403);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [participantId]);
    server.serializeAttachment({ participantId, name: participant.name, selectedFile: null } satisfies SocketAttachment);

    const participants = this.onlineParticipants();
    this.broadcast({ type: "presence:updated", participants });
    server.send(JSON.stringify({
      type: "room:sync",
      participants,
    }));

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket: WebSocket, rawMessage: string | ArrayBuffer): void {
    if (typeof rawMessage !== "string" || rawMessage.length > 70_000) return;
    let raw: unknown;
    try {
      raw = JSON.parse(rawMessage) as unknown;
    } catch {
      return;
    }
    const parsed = clientRoomEventSchema.safeParse(raw);
    if (!parsed.success) return;
    const message = parsed.data;

    if (message.type === "heartbeat") {
      socket.send(JSON.stringify({ type: "heartbeat:ack", at: Date.now() }));
      return;
    }
    const eventId = message.eventId.slice(0, 80);
    try {
      this.ctx.storage.sql.exec("INSERT INTO seen_events (event_id, seen_at) VALUES (?, ?)", eventId, Date.now());
    } catch {
      return;
    }

    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) return;
    if (message.type === "rtc:signal") {
      const target = this.ctx.getWebSockets().find((candidate) => {
        if (candidate.readyState !== WebSocket.OPEN) return false;
        const targetAttachment = candidate.deserializeAttachment() as SocketAttachment | null;
        return targetAttachment?.participantId === message.to;
      });
      if (target) {
        target.send(JSON.stringify({ type: "rtc:signal", from: attachment.participantId, signal: message.signal }));
      } else {
        socket.send(JSON.stringify({ type: "error", message: "That peer is no longer connected." }));
      }
      return;
    }
    if (message.type === "file:selected") {
      attachment.selectedFile = { ...message.file, selectedAt: Date.now() };
      socket.serializeAttachment(attachment);
      this.broadcast({ type: "presence:updated", participants: this.onlineParticipants() });
      return;
    }
    if (message.type === "file:selection-cleared") {
      attachment.selectedFile = null;
      socket.serializeAttachment(attachment);
      this.broadcast({ type: "presence:updated", participants: this.onlineParticipants() });
    }
  }

  webSocketClose(socket: WebSocket): void {
    try {
      socket.close();
    } catch {
      // The platform may already have closed the socket.
    }
    this.broadcast({ type: "presence:updated", participants: this.onlineParticipants() });
  }

  webSocketError(socket: WebSocket): void {
    try {
      socket.close(1011, "Connection error");
    } catch {
      // The platform may already have closed the socket.
    }
  }

  async alarm(): Promise<void> {
    const room = this.getRoom();
    if (!room || room.expired) return;
    if (room.expires_at > Date.now()) {
      await this.ctx.storage.setAlarm(room.expires_at);
      return;
    }
    this.ctx.storage.sql.exec("UPDATE rooms SET expired = 1 WHERE room_id = ?", room.room_id);
    await this.env.DB.prepare("DELETE FROM rooms WHERE room_id = ?").bind(room.room_id).run();
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(JSON.stringify({ type: "room:expired" }));
        socket.close(1000, "Room expired");
      } catch {
        // A disconnected socket does not block expiration of the room.
      }
    }
  }

  private getRoom(): RoomRecord | undefined {
    return this.ctx.storage.sql.exec<RoomRecord>("SELECT * FROM rooms LIMIT 1").toArray()[0];
  }

  private async digest(value: string): Promise<string> {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  private onlineParticipants(): OnlineParticipant[] {
    const online = new Map<string, OnlineParticipant>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      if (attachment) {
        const selectedFile = attachment.selectedFile;
        const participant: OnlineParticipant = {
          ...attachment,
          attachedFiles: selectedFile ? [{
            fileId: JSON.stringify([attachment.participantId, selectedFile.name, selectedFile.size, selectedFile.type, selectedFile.selectedAt]),
            participantId: attachment.participantId,
            name: selectedFile.name,
            size: selectedFile.size,
            type: selectedFile.type,
            attachedAt: selectedFile.selectedAt,
          }] : [],
        };
        const current = online.get(attachment.participantId);
        online.set(attachment.participantId, current?.selectedFile ? current : participant);
      }
    }
    return Array.from(online.values());
  }

  private broadcast(message: unknown): void {
    const payload = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState === WebSocket.OPEN) socket.send(payload);
    }
  }
}

