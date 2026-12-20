import { peerPublicKeySchema, type PeerPublicKey } from "@/types/events";
import type { RoomCredentials } from "@/lib/rooms";

type KeyRecord = {
  id: string;
  privateKey: CryptoKey;
  publicKey: PeerPublicKey;
};

export type PeerPublicKeyRecord = {
  participantId: string;
  publicKey: PeerPublicKey;
  updatedAt: number;
};

const DATABASE_NAME = "wormhole-peer-keys";
const STORE_NAME = "keypairs";
const workerBaseUrl = process.env.NEXT_PUBLIC_WORKER_API_URL ?? "http://localhost:8787";

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local key storage"));
  });
}

async function readLocalKey(id: string): Promise<KeyRecord | null> {
  const database = await openKeyDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(id) as IDBRequest<KeyRecord | undefined>;
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error ?? new Error("Could not read local key"));
    });
  } finally {
    database.close();
  }
}

async function saveLocalKey(record: KeyRecord): Promise<void> {
  const database = await openKeyDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save local key"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Local key save was cancelled"));
    });
  } finally {
    database.close();
  }
}

async function getOrCreateKey(roomId: string, participantId: string): Promise<KeyRecord> {
  const id = `${roomId}:${participantId}`;
  const existing = await readLocalKey(id);
  if (existing) return existing;

  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveKey"],
  ) as CryptoKeyPair;
  const publicKey = peerPublicKeySchema.parse(await crypto.subtle.exportKey("jwk", pair.publicKey));
  const record = { id, privateKey: pair.privateKey, publicKey };
  await saveLocalKey(record);
  return record;
}

export async function publishAndLoadPeerKeys(
  roomId: string,
  credentials: RoomCredentials,
): Promise<PeerPublicKeyRecord[]> {
  const localKey = await getOrCreateKey(roomId, credentials.participantId);
  const endpoint = `${workerBaseUrl}/api/rooms/${roomId}/keys`;
  const headers = {
    Authorization: `Bearer ${credentials.participantCapability}`,
    "Content-Type": "application/json",
  };

  const published = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ participantId: credentials.participantId, publicKey: localKey.publicKey }),
  });
  if (!published.ok) {
    throw new Error("Could not publish the room’s public encryption key.");
  }

  return loadPeerKeys(roomId, credentials);
}

export async function loadPeerKeys(
  roomId: string,
  credentials: RoomCredentials,
): Promise<PeerPublicKeyRecord[]> {
  const endpoint = `${workerBaseUrl}/api/rooms/${roomId}/keys`;
  const response = await fetch(`${endpoint}?participantId=${encodeURIComponent(credentials.participantId)}`, {
    headers: { Authorization: `Bearer ${credentials.participantCapability}` },
    cache: "no-store",
  });
  const result = (await response.json()) as { keys?: Array<{ participantId: string; publicKey: unknown; updatedAt: number }> };
  if (!response.ok || !Array.isArray(result.keys)) {
    throw new Error("Could not load other participants’ public keys.");
  }
  return result.keys.map((key) => ({
    participantId: key.participantId,
    publicKey: peerPublicKeySchema.parse(key.publicKey),
    updatedAt: key.updatedAt,
  }));
}

export async function derivePeerTransferKey(
  roomId: string,
  participantId: string,
  peerPublicKey: PeerPublicKey,
): Promise<CryptoKey> {
  const localKey = await getOrCreateKey(roomId, participantId);
  const importedPeerKey = await crypto.subtle.importKey(
    "jwk",
    peerPublicKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  return crypto.subtle.deriveKey(
    { name: "ECDH", public: importedPeerKey },
    localKey.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
