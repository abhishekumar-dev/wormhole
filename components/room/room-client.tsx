"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Clipboard, File, X } from "lucide-react";
import { useRoomSocket } from "@/hooks/use-room-socket";
import { usePeerTransfer } from "@/hooks/use-peer-transfer";
import { loadPeerKeys, publishAndLoadPeerKeys, type PeerPublicKeyRecord } from "@/lib/key-exchange";
import { readCredentials, type RoomCredentials } from "@/lib/rooms";
import { useRoomStore } from "@/stores/room-store";

type Props = { roomId: string };

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

export function RoomClient({ roomId }: Props) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [credentials] = useState<RoomCredentials | null>(() =>
    typeof window === "undefined" ? null : readCredentials(roomId),
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [peerKeys, setPeerKeys] = useState<PeerPublicKeyRecord[]>([]);
  const participants = useRoomStore((state) => state.participants);
  const connection = useRoomStore((state) => state.connection);
  const peerKeyRevision = useRoomStore((state) => state.peerKeyRevision);
  const { send, subscribeSignal } = useRoomSocket(roomId, credentials);
  const { transfers, receivedFiles, incomingOffers, acceptOffer, declineOffer, peerStates } = usePeerTransfer(roomId, credentials, participants, selectedFile, peerKeys, send, subscribeSignal);
  const remoteParticipants = participants.filter((participant) => participant.participantId !== credentials?.participantId);
  const connectedPeerCount = remoteParticipants.filter((participant) => peerStates[participant.participantId] === "connected").length;

  useEffect(() => {
    if (connection !== "connected") return;
    send(selectedFile
      ? { type: "file:selected", eventId: crypto.randomUUID(), file: { name: selectedFile.name.slice(0, 120), size: selectedFile.size, type: selectedFile.type.slice(0, 120) } }
      : { type: "file:selection-cleared", eventId: crypto.randomUUID() });
  }, [connection, selectedFile, send]);

  useEffect(() => {
    if (credentials) return;
    router.replace(`/join?room=${roomId}`);
  }, [credentials, roomId, router]);

  useEffect(() => {
    if (!credentials) return;
    let cancelled = false;
    void publishAndLoadPeerKeys(roomId, credentials)
      .then((keys) => { if (!cancelled) setPeerKeys(keys); })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not exchange peer keys.");
      });
    return () => { cancelled = true; };
  }, [credentials, roomId]);

  useEffect(() => {
    if (!credentials || peerKeyRevision === 0) return;
    let cancelled = false;
    void loadPeerKeys(roomId, credentials)
      .then((keys) => { if (!cancelled) setPeerKeys(keys); })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load peer keys.");
      });
    return () => { cancelled = true; };
  }, [credentials, peerKeyRevision, roomId]);

  const connectionText = {
    connecting: "Connecting",
    connected: "Connected",
    reconnecting: "Reconnecting",
    disconnected: "Offline",
  }[connection];

  const chooseFile = useCallback((file: File | null) => {
    setError("");
    setSelectedFile(file);
  }, []);

  async function copyInvite() {
    if (!credentials) return;
    try {
      await navigator.clipboard.writeText(roomId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Could not copy the room code. Select the code shown in the room header to copy it.");
    }
  }

  return (
    <div>
      <header>
        <Link href="/">wormhole</Link>{" "}
        <span>{connectionText}</span>{" "}
        <button type="button" onClick={copyInvite}>
            {copied ? <Check size={14} /> : <Clipboard size={14} />}
          {copied ? "Copied" : "Copy room code"}
        </button>
      </header>

      <main>
        <p>SHARED ROOM</p>
        <h1>{roomId.slice(0, 8).toUpperCase()}</h1>
        <p>Room code: <code>{roomId}</code></p>

        {error ? <p role="alert">{error}</p> : null}

        <section>
          <h2>Share a file</h2>
          <p>File stays on your device.</p>
          <div>
            <input
              ref={fileInput}
              type="file"
              aria-label="Choose a file to send to room participants"
              onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
            />
            {selectedFile ? (
              <div>
                <File size={17} />
                <span>{selectedFile.name}</span>{" "}
                <span>{formatBytes(selectedFile.size)}</span>{" "}
                <button type="button" aria-label="Clear selection" onClick={() => { if (fileInput.current) fileInput.current.value = ""; chooseFile(null); }}><X size={15} /> Clear</button>
              </div>
            ) : <p>Select a file to send it to the people in this room.</p>}
          </div>
          <p>Files up to 512 MB transfer directly to peers. File data does not pass through the Worker.</p>
          <div aria-live="polite">
            {transfers.filter((transfer) => transfer.direction === "receiving").map((transfer) => (
              <p key={transfer.id}>
                Downloading {transfer.name}{transfer.status === "connecting" ? " · starting" : ""}
                {transfer.status === "transferring" ? ` · ${formatBytes(transfer.speedBytesPerSecond ?? 0)}/s` : ""}
                {transfer.error ? ` · ${transfer.error}` : ""}
                {transfer.status === "transferring" || transfer.status === "connecting" || transfer.status === "complete" ? (
                  <progress aria-label={`Downloading ${transfer.name}`} value={transfer.bytes} max={Math.max(transfer.size, 1)} />
                ) : null}
              </p>
            ))}
          </div>
          {incomingOffers.length ? (
            <section>
              <h3>Incoming files</h3>
              <ul>
                {incomingOffers.map((offer) => {
                  return (
                    <li key={offer.id}>
                      {offer.name} · {formatBytes(offer.size)}{" "}
                      <button type="button" onClick={() => acceptOffer(offer.id)}>Accept and download</button>{" "}
                      <button type="button" onClick={() => declineOffer(offer.id)}>Decline</button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {receivedFiles.length ? (
            <section>
              <h3>Received files</h3>
              <ul>
                {receivedFiles.map((file) => (
                  <li key={file.id}><a href={file.url} download={file.name}>{file.name}</a> · {formatBytes(file.size)}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </section>

        <section>
          <h2>People here · {participants.length} online</h2>
          <p>Peer connections · {connectedPeerCount} of {remoteParticipants.length} connected</p>
          {participants.length ? (
            <ul>
              {participants.map((participant) => (
                <li key={participant.participantId}>
                  <span>{initials(participant.name)} · </span>
                  <div>
                    <b>{participant.name}{participant.participantId === credentials?.participantId ? <span> (you)</span> : null}</b>
                    {participant.attachedFiles.length ? (
                      <ul>
                        {participant.attachedFiles.map((file) => (
                          <li key={file.fileId}>{file.name} · {formatBytes(file.size)}</li>
                        ))}
                      </ul>
                    ) : participant.selectedFile ? (
                      <p>{participant.selectedFile.name} · {formatBytes(participant.selectedFile.size)}</p>
                    ) : <p>In the room</p>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p>Waiting for someone to join. Copy the room code to share this room.</p>}
        </section>
      </main>
    </div>
  );
}
