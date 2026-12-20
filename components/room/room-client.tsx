"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Clipboard, File, Upload, X } from "lucide-react";
import { useRoomSocket } from "@/hooks/use-room-socket";
import { usePeerTransfer } from "@/hooks/use-peer-transfer";
import { loadPeerKeys, publishAndLoadPeerKeys, type PeerPublicKeyRecord } from "@/lib/key-exchange";
import { readCredentials, type RoomCredentials } from "@/lib/rooms";
import { useRoomStore } from "@/stores/room-store";
import { SiteHeader } from "@/components/ui/site-header";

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
  const [draggingFile, setDraggingFile] = useState(false);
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
    <>
      <SiteHeader status={connectionText}>
        <button className="button button-ghost copy-room" type="button" onClick={copyInvite}>
          {copied ? <Check size={15} /> : <Clipboard size={15} />}{copied ? "Copied" : "Copy room code"}
        </button>
      </SiteHeader>
      <main className="room-main">
        <div className="room-grid">
          <section className="card share-card">
            <p className="eyebrow">SHARED ROOM</p>
            <h1 className="room-code">{roomId.slice(0, 8).toUpperCase()}</h1>
            <p className="full-code">Room code: <code>{roomId}</code></p>
            {error ? <p className="form-error" role="alert">{error}</p> : null}
            <h2 className="share-heading">Share a file</h2>
            <label
              className={`drop-zone${draggingFile ? " drop-zone-over" : ""}`}
              onDragOver={(event) => { event.preventDefault(); setDraggingFile(true); }}
              onDragLeave={() => setDraggingFile(false)}
              onDrop={(event) => { event.preventDefault(); setDraggingFile(false); chooseFile(event.dataTransfer.files?.[0] ?? null); }}
            >
              <input
                ref={fileInput}
                className="file-input-hidden"
                type="file"
                aria-label="Choose a file to send to room participants"
                onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              />
              <Upload size={27} aria-hidden="true" />
              <strong>{selectedFile ? "Choose another file" : "Choose a file"}</strong>
              <span>or drop it here. It stays on your device and goes straight to people in the room.</span>
            </label>
            {selectedFile ? (
              <div className="selected-file">
                <File size={16} aria-hidden="true" />
                <span className="selected-name">{selectedFile.name}</span>
                <span className="muted">{formatBytes(selectedFile.size)}</span>
                <button className="text-button" type="button" aria-label="Clear selected file" onClick={() => { if (fileInput.current) fileInput.current.value = ""; chooseFile(null); }}><X size={15} /> Clear</button>
              </div>
            ) : null}
            <p className="file-note">Files up to 512 MB transfer directly to peers. File data doesn’t pass through the Worker.</p>
          </section>

          <section className="card people-card">
            <div className="section-title-row">
              <h2>People here</h2>
              <span className="online-pill">{participants.length} online</span>
            </div>
            <p className="muted peer-count">Peer connections · {connectedPeerCount} of {remoteParticipants.length} connected</p>
            {participants.length ? (
              <ul className="people-list">
                {participants.map((participant) => (
                  <li className="person" key={participant.participantId}>
                    <span className="avatar" aria-hidden="true">{initials(participant.name)}</span>
                    <div className="person-info">
                      <strong>{participant.name}{participant.participantId === credentials?.participantId ? <span className="you-label"> (you)</span> : null}</strong>
                      {participant.attachedFiles.length ? (
                        <ul className="participant-files">
                          {participant.attachedFiles.map((file) => <li key={file.fileId}>{file.name} · {formatBytes(file.size)}</li>)}
                        </ul>
                      ) : participant.selectedFile ? (
                        <span className="person-file">{participant.selectedFile.name} · {formatBytes(participant.selectedFile.size)}</span>
                      ) : <span className="muted person-file">In the room</span>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="empty-state">Waiting for someone to join. Copy the room code to invite them.</p>}
          </section>
        </div>

        <section className="card transfers-card" aria-live="polite">
          <h2>Transfers</h2>
          {incomingOffers.length ? (
            <div className="transfer-list">
              {incomingOffers.map((offer) => (
                <div className="transfer-item" key={offer.id}>
                  <div className="transfer-name"><File size={17} /><strong>{offer.name}</strong><span className="muted">{formatBytes(offer.size)}</span></div>
                  <div className="transfer-actions">
                    <button className="button button-small button-primary" type="button" onClick={() => acceptOffer(offer.id)}>Accept</button>
                    <button className="button button-small button-ghost" type="button" onClick={() => declineOffer(offer.id)}>Decline</button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {transfers.filter((transfer) => transfer.direction === "receiving").map((transfer) => (
            <div className="transfer-item transfer-progress-item" key={transfer.id}>
              <div className="transfer-status-row">
                <strong>{transfer.status === "complete" ? "Received" : "Downloading"} {transfer.name}</strong>
                <span className="muted">
                  {transfer.status === "transferring" ? `${formatBytes(transfer.speedBytesPerSecond ?? 0)}/s` : transfer.error ?? (transfer.status === "connecting" ? "Starting…" : transfer.status === "complete" ? "Complete" : "")}
                </span>
              </div>
              {transfer.status === "transferring" || transfer.status === "connecting" || transfer.status === "complete" ? (
                <progress className="transfer-progress" aria-label={`Downloading ${transfer.name}`} value={transfer.bytes} max={Math.max(transfer.size, 1)} />
              ) : null}
            </div>
          ))}
          {receivedFiles.length ? (
            <ul className="received-files">
              {receivedFiles.map((file) => <li key={file.id}><File size={16} /><a href={file.url} download={file.name}>{file.name}</a><span className="muted">{formatBytes(file.size)}</span></li>)}
            </ul>
          ) : null}
          {!incomingOffers.length && !transfers.some((transfer) => transfer.direction === "receiving") && !receivedFiles.length ? (
            <p className="empty-state">Nothing moving yet. Choose a file to send it through the wormhole.</p>
          ) : null}
        </section>
        <footer className="room-footer">Rooms are coordinated by Cloudflare and expire after 24 hours.</footer>
      </main>
    </>
  );
}
