export type RoomCredentials = {
  participantId: string;
  participantCapability: string;
  name: string;
};

const workerBaseUrl = process.env.NEXT_PUBLIC_WORKER_API_URL ?? "http://localhost:8787";

export function credentialsKey(roomId: string): string {
  return `wormhole:room:${roomId}`;
}

export function readCredentials(roomId: string): RoomCredentials | null {
  try {
    const stored = sessionStorage.getItem(credentialsKey(roomId));
    return stored ? (JSON.parse(stored) as RoomCredentials) : null;
  } catch {
    return null;
  }
}

export function saveCredentials(roomId: string, credentials: RoomCredentials): void {
  sessionStorage.setItem(credentialsKey(roomId), JSON.stringify(credentials));
}

export async function createRoom(): Promise<{ roomId: string; expiresAt: number }> {
  const response = await fetch(`${workerBaseUrl}/api/rooms`, { method: "POST" });
  const result = (await response.json()) as { roomId?: string; expiresAt?: number; error?: string };
  if (!response.ok || !result.roomId || !result.expiresAt) {
    throw new Error(result.error ?? "Could not create a room. Check that the Wormhole Worker is running.");
  }
  return { roomId: result.roomId, expiresAt: result.expiresAt };
}

export async function joinRoom(roomId: string, name: string): Promise<RoomCredentials> {
  const response = await fetch(`${workerBaseUrl}/api/rooms/${roomId}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const result = (await response.json()) as {
    participantId?: string;
    participantCapability?: string;
    name?: string;
    error?: string;
  };
  if (!response.ok || !result.participantId || !result.participantCapability || !result.name) {
    throw new Error(result.error ?? "Could not join this room.");
  }
  const credentials = {
    participantId: result.participantId,
    participantCapability: result.participantCapability,
    name: result.name,
  };
  saveCredentials(roomId, credentials);
  return credentials;
}

export function roomSocketUrl(roomId: string, credentials: RoomCredentials): string {
  const url = new URL(`${workerBaseUrl}/api/rooms/${roomId}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("participantId", credentials.participantId);
  url.searchParams.set("capability", credentials.participantCapability);
  return url.toString();
}
