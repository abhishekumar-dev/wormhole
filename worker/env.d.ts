interface Env {
  ROOMS: DurableObjectNamespace;
  DB: D1Database;
  ROOM_TTL_SECONDS: string;
  ALLOWED_ORIGIN: string;
}
