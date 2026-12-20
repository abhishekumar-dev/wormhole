"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { PeerPublicKeyRecord } from "@/lib/key-exchange";
import { derivePeerTransferKey, loadPeerKeys } from "@/lib/key-exchange";
import type { RoomCredentials } from "@/lib/rooms";
import type { Participant } from "@/stores/room-store";
import type { RtcSignal } from "@/types/events";

const MAX_CHUNK_SIZE = 256 * 1024;
const ENCRYPTED_FRAME_OVERHEAD = 12 + 16;
const DEFAULT_MAX_MESSAGE_SIZE = 64 * 1024;
const MAX_FILE_SIZE = 512 * 1024 * 1024;
const BUFFER_HIGH_WATER = 4 * 1024 * 1024;
const BUFFER_LOW_WATER = 1024 * 1024;
const GOOGLE_STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
  { urls: "stun:stun4.l.google.com:19302" },
];
const textEncoder = new TextEncoder();

type Transfer = {
  id: string;
  name: string;
  size: number;
  bytes: number;
  peerId: string;
  direction: "sending" | "receiving";
  status: "connecting" | "offered" | "transferring" | "complete" | "error";
  error?: string;
  speedBytesPerSecond?: number;
};

export type ReceivedFile = {
  id: string;
  name: string;
  size: number;
  url: string;
};

export type IncomingOffer = {
  id: string;
  name: string;
  size: number;
  peerId: string;
};

type PendingSend = { id: string; file: File };

type ReceivingFile = {
  id: string;
  name: string;
  size: number;
  type: string;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number;
  receivedBytes: number;
  lastProgressAt: number;
  chunks: BlobPart[];
  key: Promise<CryptoKey>;
};

type PeerConnectionEntry = {
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  makingOffer: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  receiveFile: ReceivingFile | null;
  processing: Promise<void>;
  sentFile: File | null;
  sentChannel: RTCDataChannel | null;
  sendingFile: File | null;
  activeSend: Transfer | null;
  pendingSend: PendingSend | null;
  acceptedOffer: IncomingOffer | null;
  iceRestartAttempts: number;
  restartTimer?: ReturnType<typeof setTimeout>;
};

type SignalSubscription = (listener: (from: string, signal: RtcSignal) => void) => () => void;
type SendEvent = (message: { type: "rtc:signal"; eventId: string; to: string; signal: RtcSignal }) => boolean;

function safeName(name: string): string {
  return name.replace(/[\\/\0-\x1f\x7f]/g, "_").slice(0, 180) || "shared-file";
}

function getChunkSize(pc: RTCPeerConnection): number {
  const messageLimit = pc.sctp?.maxMessageSize || DEFAULT_MAX_MESSAGE_SIZE;
  return Math.max(1024, Math.min(MAX_CHUNK_SIZE, messageLimit - ENCRYPTED_FRAME_OVERHEAD));
}

function isFileControl(value: unknown): value is Record<string, unknown> & { type: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return candidate.type === "file:offer" || candidate.type === "file:start" || candidate.type === "file:end" || candidate.type === "file:complete" || candidate.type === "file:accept" || candidate.type === "file:decline" || candidate.type === "file:cancel" || candidate.type === "file:reject";
}

export function usePeerTransfer(
  roomId: string,
  credentials: RoomCredentials | null,
  participants: Participant[],
  selectedFile: File | null,
  peerKeys: PeerPublicKeyRecord[],
  send: SendEvent,
  subscribeSignal: SignalSubscription,
) {
  const entriesRef = useRef(new Map<string, PeerConnectionEntry>());
  const fileRef = useRef<File | null>(selectedFile);
  const credentialsRef = useRef<RoomCredentials | null>(credentials);
  const peerKeysRef = useRef(peerKeys);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [receivedFiles, setReceivedFiles] = useState<ReceivedFile[]>([]);
  const [incomingOffers, setIncomingOffers] = useState<IncomingOffer[]>([]);
  const [peerStates, setPeerStates] = useState<Record<string, RTCPeerConnectionState>>({});
  const receivedUrlsRef = useRef(new Set<string>());
  const completedTransferTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const transferSpeedRef = useRef(new Map<string, { bytes: number; at: number; speed: number }>());

  useEffect(() => {
    fileRef.current = selectedFile;
    credentialsRef.current = credentials;
    peerKeysRef.current = peerKeys;
  }, [credentials, peerKeys, selectedFile]);

  const updateTransfer = useCallback((transfer: Transfer) => {
    let updatedTransfer = transfer;
    if (transfer.direction === "receiving" && transfer.status === "transferring") {
      const now = performance.now();
      const previous = transferSpeedRef.current.get(transfer.id);
      const instantSpeed = previous && now > previous.at
        ? Math.max(0, (transfer.bytes - previous.bytes) * 1000 / (now - previous.at))
        : 0;
      const speed = previous ? previous.speed * 0.65 + instantSpeed * 0.35 : instantSpeed;
      transferSpeedRef.current.set(transfer.id, { bytes: transfer.bytes, at: now, speed });
      updatedTransfer = { ...transfer, speedBytesPerSecond: speed };
    } else if (transfer.direction === "receiving" && transfer.status === "complete") {
      const previous = transferSpeedRef.current.get(transfer.id);
      if (previous) updatedTransfer = { ...transfer, speedBytesPerSecond: previous.speed };
      transferSpeedRef.current.delete(transfer.id);
    } else if (transfer.direction === "receiving" && transfer.status === "error") {
      transferSpeedRef.current.delete(transfer.id);
    }
    setTransfers((current) => {
      const index = current.findIndex((item) => item.id === updatedTransfer.id);
      if (index < 0) return [...current.slice(-19), updatedTransfer];
      const next = current.slice();
      next[index] = updatedTransfer;
      return next;
    });
    if (transfer.direction === "receiving" && transfer.status === "complete" && !completedTransferTimersRef.current.has(transfer.id)) {
      const timer = setTimeout(() => {
        setTransfers((current) => current.filter((item) => item.id !== transfer.id));
        transferSpeedRef.current.delete(transfer.id);
        completedTransferTimersRef.current.delete(transfer.id);
      }, 1200);
      completedTransferTimersRef.current.set(transfer.id, timer);
    }
  }, []);

  const noteConnectionError = useCallback((peerId: string, error: unknown) => {
    const file = fileRef.current;
    updateTransfer({
      id: `peer:${peerId}`,
      name: file?.name ?? "Peer connection",
      size: file?.size ?? 0,
      bytes: 0,
      peerId,
      direction: "sending",
      status: "error",
      error: error instanceof Error ? error.message : "Peer connection failed.",
    });
  }, [updateTransfer]);

  const sendSignal = useCallback((to: string, signal: RtcSignal) => {
    send({ type: "rtc:signal", eventId: crypto.randomUUID(), to, signal });
  }, [send]);

  const offerFileToPeer = useCallback((peerId: string, entry: PeerConnectionEntry, file: File) => {
    const channel = entry.channel;
    if (!channel || channel.readyState !== "open") return;
    if (entry.sentFile === file && entry.sentChannel === channel) return;
    if (entry.pendingSend?.file === file || entry.sendingFile || entry.activeSend?.status === "transferring") return;
    if (entry.pendingSend) {
      const previous = entry.pendingSend;
      channel.send(JSON.stringify({ type: "file:cancel", id: previous.id }));
      updateTransfer({ id: previous.id, name: previous.file.name, size: previous.file.size, bytes: 0, peerId, direction: "sending", status: "error", error: "Replaced by a new file selection." });
      entry.pendingSend = null;
    }
    if (file.size > MAX_FILE_SIZE) {
      updateTransfer({ id: `${peerId}:${file.name}`, name: file.name, size: file.size, bytes: 0, peerId, direction: "sending", status: "error", error: "Maximum file size is 512 MB." });
      return;
    }
    const transferId = crypto.randomUUID();
    try {
      channel.send(JSON.stringify({
        type: "file:offer",
        id: transferId,
        name: safeName(file.name),
        size: file.size,
      }));
      entry.pendingSend = { id: transferId, file };
      updateTransfer({ id: transferId, name: file.name, size: file.size, bytes: 0, peerId, direction: "sending", status: "offered" });
    } catch (error) {
      updateTransfer({ id: transferId, name: file.name, size: file.size, bytes: 0, peerId, direction: "sending", status: "error", error: error instanceof Error ? error.message : "Could not offer this file." });
    }
  }, [updateTransfer]);

  const startFileTransfer = useCallback(async (peerId: string, entry: PeerConnectionEntry, file: File, transferId: string) => {
    const channel = entry.channel;
    const ownCredentials = credentialsRef.current;
    if (!channel || channel.readyState !== "open" || !ownCredentials || entry.sendingFile) return;
    const chunkSize = getChunkSize(entry.pc);
    const totalChunks = Math.ceil(file.size / chunkSize);
    const transfer: Transfer = { id: transferId, name: file.name, size: file.size, bytes: 0, peerId, direction: "sending", status: "transferring" };
    entry.sendingFile = file;
    entry.activeSend = transfer;
    updateTransfer(transfer);

    try {
      let publicKey = peerKeysRef.current.find((item) => item.participantId === peerId)?.publicKey;
      if (!publicKey) {
        const refreshed = await loadPeerKeys(roomId, ownCredentials);
        peerKeysRef.current = refreshed;
        publicKey = refreshed.find((item) => item.participantId === peerId)?.publicKey;
      }
      if (!publicKey) throw new Error("Could not find the recipient’s public key.");
      const key = await derivePeerTransferKey(roomId, ownCredentials.participantId, publicKey);
      channel.send(JSON.stringify({ type: "file:start", id: transferId, name: safeName(file.name), size: file.size, mimeType: file.type.slice(0, 120), chunkSize, totalChunks }));
      let lastProgressAt = 0;
      for (let index = 0; index < totalChunks; index += 1) {
        await waitForBuffer(channel);
        const chunk = await file.slice(index * chunkSize, Math.min((index + 1) * chunkSize, file.size)).arrayBuffer();
        const nonce = crypto.getRandomValues(new Uint8Array(12));
        const encrypted = await crypto.subtle.encrypt(
          { name: "AES-GCM", iv: nonce, additionalData: textEncoder.encode(`${transferId}:${index}`) },
          key,
          chunk,
        );
        const frame = new Uint8Array(nonce.byteLength + encrypted.byteLength);
        frame.set(nonce, 0);
        frame.set(new Uint8Array(encrypted), nonce.byteLength);
        channel.send(frame.buffer as ArrayBuffer);
        transfer.bytes = Math.min(file.size, (index + 1) * chunkSize);
        if (Date.now() - lastProgressAt > 200 || index === totalChunks - 1) {
          updateTransfer({ ...transfer });
          lastProgressAt = Date.now();
        }
      }
      channel.send(JSON.stringify({ type: "file:end", id: transferId }));
      entry.sentFile = file;
      entry.sentChannel = channel;
      transfer.bytes = file.size;
      updateTransfer({ ...transfer });
    } catch (error) {
      if (entry.activeSend?.id === transferId) entry.activeSend = null;
      const reason = error instanceof Error ? error.message : "Transfer failed.";
      updateTransfer({ ...transfer, status: "error", error: reason });
      try { channel.send(JSON.stringify({ type: "file:reject", id: transferId, reason })); } catch { /* The peer may already be disconnected. */ }
    } finally {
      entry.sendingFile = null;
    }
  }, [roomId, updateTransfer]);

  const attachDataChannel = useCallback((peerId: string, entry: PeerConnectionEntry, channel: RTCDataChannel) => {
    entry.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = BUFFER_LOW_WATER;
    channel.onopen = () => {
      setPeerStates((current) => ({ ...current, [peerId]: "connected" }));
      const file = fileRef.current;
      if (file) offerFileToPeer(peerId, entry, file);
    };
    const processMessage = (data: string | Blob | ArrayBuffer) => processDataMessage(
      peerId,
      entry,
      channel,
      data,
      roomId,
      credentialsRef.current?.participantId ?? "",
      peerKeysRef.current,
      async () => {
        const currentCredentials = credentialsRef.current;
        if (!currentCredentials) return peerKeysRef.current;
        const refreshed = await loadPeerKeys(roomId, currentCredentials);
        peerKeysRef.current = refreshed;
        return refreshed;
      },
      (transferId: string) => {
        const pending = entry.pendingSend;
        if (pending?.id !== transferId) return;
        entry.pendingSend = null;
        void startFileTransfer(peerId, entry, pending.file, transferId);
      },
      () => {
        const nextFile = fileRef.current;
        if (nextFile) offerFileToPeer(peerId, entry, nextFile);
      },
      updateTransfer,
      setReceivedFiles,
      setIncomingOffers,
      receivedUrlsRef.current,
    );
    const handleMessageError = (error: unknown) => {
      const receive = entry.receiveFile;
      const accepted = entry.acceptedOffer;
      const rejectedId = receive?.id ?? accepted?.id;
      if (!rejectedId) return;
      const reason = error instanceof Error ? error.message : "Could not receive file.";
      updateTransfer({ id: rejectedId, name: receive?.name ?? accepted?.name ?? "File transfer", size: receive?.size ?? accepted?.size ?? 0, bytes: receive?.receivedBytes ?? 0, peerId, direction: "receiving", status: "error", error: reason });
      entry.receiveFile = null;
      entry.acceptedOffer = null;
      try { channel.send(JSON.stringify({ type: "file:reject", id: rejectedId, reason })); } catch { /* The peer may already be disconnected. */ }
    };
    channel.onmessage = (event) => {
      entry.processing = entry.processing
        .then(() => processMessage(event.data))
        .catch(handleMessageError);
    };
    channel.onclose = () => {
      const sending = entry.activeSend;
      if (sending?.status === "transferring") {
        updateTransfer({ ...sending, status: "error", error: "Peer connection closed before transfer finished." });
        entry.activeSend = null;
      }
      const receive = entry.receiveFile;
      if (receive && receive.receivedBytes < receive.size) {
        updateTransfer({ id: receive.id, name: receive.name, size: receive.size, bytes: receive.receivedBytes, peerId, direction: "receiving", status: "error", error: "Connection closed before the file finished." });
        entry.receiveFile = null;
      }
      const pending = entry.pendingSend;
      if (pending) {
        entry.pendingSend = null;
        updateTransfer({ id: pending.id, name: pending.file.name, size: pending.file.size, bytes: 0, peerId, direction: "sending", status: "error", error: "The recipient connection closed before accepting the file." });
      }
      const accepted = entry.acceptedOffer;
      if (accepted) {
        updateTransfer({ id: accepted.id, name: accepted.name, size: accepted.size, bytes: 0, peerId, direction: "receiving", status: "error", error: "The sender disconnected before the file arrived." });
        entry.acceptedOffer = null;
      }
      setIncomingOffers((current) => current.filter((offer) => offer.peerId !== peerId));
    };
    const file = fileRef.current;
    if (channel.readyState === "open" && file) offerFileToPeer(peerId, entry, file);
  }, [offerFileToPeer, roomId, startFileTransfer, updateTransfer]);

  const getOrCreateEntry = useCallback((peerId: string): PeerConnectionEntry => {
    const existing = entriesRef.current.get(peerId);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: GOOGLE_STUN_SERVERS });
    const entry: PeerConnectionEntry = {
      pc,
      channel: null,
      makingOffer: false,
      pendingCandidates: [],
      receiveFile: null,
      processing: Promise.resolve(),
      sentFile: null,
      sentChannel: null,
      sendingFile: null,
      activeSend: null,
      pendingSend: null,
      acceptedOffer: null,
      iceRestartAttempts: 0,
    };
    entriesRef.current.set(peerId, entry);
    const scheduleIceRestart = (delay: number) => {
      const ownId = credentialsRef.current?.participantId;
      if (!ownId || ownId.localeCompare(peerId) >= 0 || entry.restartTimer) return;
      entry.restartTimer = setTimeout(() => {
        entry.restartTimer = undefined;
        if (pc.connectionState !== "failed" && pc.connectionState !== "disconnected" && pc.connectionState !== "connecting") return;
        if (entry.iceRestartAttempts >= 2) return;
        if (pc.signalingState !== "stable") {
          scheduleIceRestart(1000);
          return;
        }
        try {
          entry.iceRestartAttempts += 1;
          pc.restartIce();
          void makeOffer(peerId, entry, sendSignal).catch((error: unknown) => noteConnectionError(peerId, error));
          scheduleIceRestart(12_000);
        } catch {
          noteConnectionError(peerId, new Error("Could not restart the peer connection."));
        }
      }, delay);
    };
    pc.onicecandidate = (event) => {
      if (!event.candidate) {
        sendSignal(peerId, { type: "candidate", candidate: "" });
        return;
      }
      const candidate = event.candidate.toJSON();
      sendSignal(peerId, {
        type: "candidate",
        candidate: candidate.candidate ?? "",
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
        usernameFragment: candidate.usernameFragment,
      });
    };
    pc.ondatachannel = (event) => attachDataChannel(peerId, entry, event.channel);
    pc.oniceconnectionstatechange = () => {
      const iceState = pc.iceConnectionState;
      const state: RTCPeerConnectionState = iceState === "completed"
        ? "connected"
        : iceState === "checking"
          ? "connecting"
          : iceState === "new"
            ? pc.connectionState
            : iceState;
      setPeerStates((current) => ({ ...current, [peerId]: state }));
    };
    pc.onconnectionstatechange = () => {
      setPeerStates((current) => ({ ...current, [peerId]: pc.connectionState }));
      if (pc.connectionState === "connected") {
        if (entry.restartTimer) clearTimeout(entry.restartTimer);
        entry.restartTimer = undefined;
        entry.iceRestartAttempts = 0;
      } else if (pc.connectionState === "failed") {
        if (entry.restartTimer) clearTimeout(entry.restartTimer);
        entry.restartTimer = undefined;
        scheduleIceRestart(0);
      } else if (pc.connectionState === "disconnected") {
        if (entry.restartTimer) clearTimeout(entry.restartTimer);
        entry.restartTimer = undefined;
        scheduleIceRestart(2500);
      } else if (pc.connectionState === "connecting") {
        scheduleIceRestart(12_000);
      }
    };
    return entry;
  }, [attachDataChannel, noteConnectionError, sendSignal]);

  useEffect(() => {
    if (!credentials) return;
    const ownId = credentials.participantId;
    const remoteIds = new Set(participants.map((participant) => participant.participantId).filter((id) => id !== ownId));
    for (const [peerId, entry] of entriesRef.current) {
      if (remoteIds.has(peerId)) continue;
      if (entry.restartTimer) clearTimeout(entry.restartTimer);
      entry.channel?.close();
      entry.pc.close();
      entriesRef.current.delete(peerId);
      setIncomingOffers((current) => current.filter((offer) => offer.peerId !== peerId));
      setPeerStates((current) => {
        const next = { ...current };
        delete next[peerId];
        return next;
      });
    }
    for (const peerId of remoteIds) {
      if (ownId.localeCompare(peerId) >= 0 || entriesRef.current.has(peerId)) continue;
      const entry = getOrCreateEntry(peerId);
      const channel = entry.pc.createDataChannel("wormhole-file", { ordered: true });
      attachDataChannel(peerId, entry, channel);
      void makeOffer(peerId, entry, sendSignal).catch((error: unknown) => noteConnectionError(peerId, error));
    }
  }, [attachDataChannel, credentials, getOrCreateEntry, noteConnectionError, participants, sendSignal]);

  useEffect(() => {
    if (!credentials) return;
    const unsubscribe = subscribeSignal((from, signal) => {
      void handleSignal(from, signal, getOrCreateEntry, sendSignal).catch((error: unknown) => noteConnectionError(from, error));
    });
    return unsubscribe;
  }, [credentials, getOrCreateEntry, noteConnectionError, sendSignal, subscribeSignal]);

  useEffect(() => {
    for (const [peerId, entry] of entriesRef.current) {
      const channel = entry.channel;
      if (!channel || channel.readyState !== "open") continue;
      if (selectedFile) offerFileToPeer(peerId, entry, selectedFile);
      else if (entry.pendingSend) {
        const pending = entry.pendingSend;
        channel.send(JSON.stringify({ type: "file:cancel", id: pending.id }));
        updateTransfer({ id: pending.id, name: pending.file.name, size: pending.file.size, bytes: 0, peerId, direction: "sending", status: "error", error: "File offer canceled." });
        entry.pendingSend = null;
      }
    }
  }, [offerFileToPeer, peerKeys, selectedFile, updateTransfer]);

  const acceptOffer = useCallback((offerId: string) => {
    const offer = incomingOffers.find((item) => item.id === offerId);
    if (!offer) return;
    const entry = entriesRef.current.get(offer.peerId);
    if (!entry || !entry.channel || entry.channel.readyState !== "open") {
      updateTransfer({ id: offer.id, name: offer.name, size: offer.size, bytes: 0, peerId: offer.peerId, direction: "receiving", status: "error", error: "The sender disconnected before the transfer started." });
      setIncomingOffers((current) => current.filter((item) => item.id !== offerId));
      return;
    }
    const channel = entry.channel;
    channel.send(JSON.stringify({ type: "file:accept", id: offer.id }));
    entry.acceptedOffer = offer;
    updateTransfer({ id: offer.id, name: offer.name, size: offer.size, bytes: 0, peerId: offer.peerId, direction: "receiving", status: "connecting" });
    setIncomingOffers((current) => current.filter((item) => item.id !== offerId));
  }, [incomingOffers, updateTransfer]);

  const declineOffer = useCallback((offerId: string) => {
    const offer = incomingOffers.find((item) => item.id === offerId);
    if (!offer) return;
    const channel = entriesRef.current.get(offer.peerId)?.channel;
    if (channel?.readyState === "open") channel.send(JSON.stringify({ type: "file:decline", id: offer.id }));
    setIncomingOffers((current) => current.filter((item) => item.id !== offerId));
  }, [incomingOffers]);

  useEffect(() => () => {
    for (const entry of entriesRef.current.values()) {
      if (entry.restartTimer) clearTimeout(entry.restartTimer);
      entry.channel?.close();
      entry.pc.close();
    }
    entriesRef.current.clear();
    for (const timer of completedTransferTimersRef.current.values()) clearTimeout(timer);
    completedTransferTimersRef.current.clear();
    for (const url of receivedUrlsRef.current) URL.revokeObjectURL(url);
    receivedUrlsRef.current.clear();
  }, []);

  return { transfers, receivedFiles, incomingOffers, acceptOffer, declineOffer, peerStates };
}

async function makeOffer(peerId: string, entry: PeerConnectionEntry, sendSignal: (to: string, signal: RtcSignal) => void) {
  if (entry.makingOffer || entry.pc.signalingState !== "stable") return;
  entry.makingOffer = true;
  try {
    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);
    const sdp = entry.pc.localDescription?.sdp;
    if (sdp) sendSignal(peerId, { type: "offer", sdp });
  } finally {
    entry.makingOffer = false;
  }
}

async function handleSignal(
  from: string,
  signal: RtcSignal,
  getOrCreateEntry: (peerId: string) => PeerConnectionEntry,
  sendSignal: (to: string, signal: RtcSignal) => void,
) {
  const entry = getOrCreateEntry(from);
  if (signal.type === "offer") {
    await entry.pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
    for (const candidate of entry.pendingCandidates.splice(0)) await entry.pc.addIceCandidate(candidate);
    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);
    const sdp = entry.pc.localDescription?.sdp;
    if (sdp) sendSignal(from, { type: "answer", sdp });
  } else if (signal.type === "answer") {
    await entry.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
    for (const candidate of entry.pendingCandidates.splice(0)) await entry.pc.addIceCandidate(candidate);
  } else if (signal.type === "candidate") {
    const candidate: RTCIceCandidateInit = {
      candidate: signal.candidate,
      sdpMid: signal.sdpMid,
      sdpMLineIndex: signal.sdpMLineIndex,
      usernameFragment: signal.usernameFragment,
    };
    if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(candidate);
    else entry.pendingCandidates.push(candidate);
  }
}

async function waitForBuffer(channel: RTCDataChannel): Promise<void> {
  while (channel.readyState === "open" && channel.bufferedAmount > BUFFER_HIGH_WATER) {
    await new Promise<void>((resolve) => {
      const resume = () => {
        channel.removeEventListener("bufferedamountlow", resume);
        channel.removeEventListener("close", resume);
        resolve();
      };
      channel.addEventListener("bufferedamountlow", resume, { once: true });
      channel.addEventListener("close", resume, { once: true });
      if (channel.bufferedAmount <= BUFFER_LOW_WATER || channel.readyState !== "open") resume();
    });
  }
  if (channel.readyState !== "open") throw new Error("Peer connection closed during transfer.");
}

async function processDataMessage(
  peerId: string,
  entry: PeerConnectionEntry,
  channel: RTCDataChannel,
  data: string | Blob | ArrayBuffer,
  roomId: string,
  ownParticipantId: string,
  peerKeys: PeerPublicKeyRecord[],
  refreshPeerKeys: () => Promise<PeerPublicKeyRecord[]>,
  acceptFile: (transferId: string) => void,
  afterTransferComplete: () => void,
  updateTransfer: (transfer: Transfer) => void,
  setReceivedFiles: Dispatch<SetStateAction<ReceivedFile[]>>,
  setIncomingOffers: Dispatch<SetStateAction<IncomingOffer[]>>,
  receivedUrls: Set<string>,
) {
  if (typeof data === "string") {
    const message = JSON.parse(data) as unknown;
    if (!isFileControl(message)) return;
    if (message.type === "file:offer") {
      if (typeof message.id !== "string" || message.id.length > 80 || typeof message.name !== "string" || typeof message.size !== "number" || !Number.isSafeInteger(message.size) || message.size < 0 || message.size > MAX_FILE_SIZE) {
        throw new Error("The sender offered an invalid file.");
      }
      const id = message.id;
      const name = message.name;
      const size = message.size;
      setIncomingOffers((current) => current.some((offer) => offer.id === id)
        ? current
        : [...current, { id, name: safeName(name), size, peerId }]);
      return;
    }
    if (message.type === "file:accept") {
      if (typeof message.id === "string") acceptFile(message.id);
      return;
    }
    if (message.type === "file:decline" || message.type === "file:cancel" || message.type === "file:reject") {
      if (typeof message.id === "string") {
        setIncomingOffers((current) => current.filter((offer) => offer.id !== message.id));
        if (entry.acceptedOffer?.id === message.id) entry.acceptedOffer = null;
        const pending = entry.pendingSend;
        const active = entry.activeSend;
        const transfer = pending?.id === message.id
          ? { id: pending.id, name: pending.file.name, size: pending.file.size, bytes: 0, peerId, direction: "sending" as const, status: "error" as const }
          : active?.id === message.id ? active : null;
        if (transfer) {
          entry.pendingSend = null;
          entry.activeSend = null;
          const reason = typeof message.reason === "string" ? message.reason.slice(0, 200) : "The recipient declined or canceled the file.";
          updateTransfer({ ...transfer, status: "error", error: reason });
        } else if (message.type === "file:reject") {
          const reason = typeof message.reason === "string" ? message.reason.slice(0, 200) : "The sender could not start the transfer.";
          updateTransfer({ id: message.id, name: "File transfer", size: 0, bytes: 0, peerId, direction: "receiving", status: "error", error: reason });
        }
      }
      return;
    }
    if (message.type === "file:start") {
      const { id, name, size, mimeType, chunkSize, totalChunks } = message;
      if (typeof id !== "string" || id.length > 80 || typeof name !== "string" || typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_SIZE || typeof chunkSize !== "number" || !Number.isSafeInteger(chunkSize) || chunkSize < 1024 || chunkSize > MAX_CHUNK_SIZE || chunkSize > getChunkSize(entry.pc) || typeof totalChunks !== "number" || totalChunks !== Math.ceil(size / chunkSize)) {
        throw new Error("Invalid incoming file metadata.");
      }
      let currentPeerKeys = peerKeys;
      let peerKey = currentPeerKeys.find((item) => item.participantId === peerId)?.publicKey;
      if (!peerKey) {
        currentPeerKeys = await refreshPeerKeys();
        peerKey = currentPeerKeys.find((item) => item.participantId === peerId)?.publicKey;
      }
      if (!peerKey) throw new Error("The sender’s public key is not available yet.");
      if (entry.receiveFile) throw new Error("Another file is already being received from this peer.");
      entry.receiveFile = {
        id,
        name: safeName(name),
        size,
        type: typeof mimeType === "string" ? mimeType.slice(0, 120) : "application/octet-stream",
        chunkSize,
        totalChunks,
        receivedChunks: 0,
        receivedBytes: 0,
        lastProgressAt: 0,
        chunks: [],
        key: derivePeerTransferKey(roomId, ownParticipantId, peerKey),
      };
      if (entry.acceptedOffer?.id === id) entry.acceptedOffer = null;
      updateTransfer({ id, name: safeName(name), size, bytes: 0, peerId, direction: "receiving", status: "transferring" });
      return;
    }
    if (message.type === "file:end") {
      const receive = entry.receiveFile;
      if (!receive || receive.id !== message.id) return;
      if (receive.receivedChunks !== receive.totalChunks || receive.receivedBytes !== receive.size) {
        throw new Error(`Only ${receive.receivedBytes} of ${receive.size} bytes arrived.`);
      }
      const blob = new Blob(receive.chunks, { type: receive.type });
      const url = URL.createObjectURL(blob);
      receivedUrls.add(url);
      setReceivedFiles((current) => {
        const next = [...current, { id: receive.id, name: receive.name, size: receive.size, url }];
        if (next.length > 20) URL.revokeObjectURL(next[0].url);
        return next.slice(-20);
      });
      updateTransfer({ id: receive.id, name: receive.name, size: receive.size, bytes: receive.size, peerId, direction: "receiving", status: "complete" });
      channel.send(JSON.stringify({ type: "file:complete", id: receive.id }));
      entry.receiveFile = null;
      return;
    }
    if (message.type === "file:complete") {
      const sent = entry.activeSend;
      if (sent && sent.id === message.id) {
        updateTransfer({ ...sent, status: "complete" });
        entry.activeSend = null;
        afterTransferComplete();
      }
    }
    return;
  }

  const receive = entry.receiveFile;
  if (!receive) return;
  const chunkIndex = receive.receivedChunks;
  if (chunkIndex >= receive.totalChunks) throw new Error("Received more file chunks than expected.");
  const frame = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(data);
  if (frame.byteLength < ENCRYPTED_FRAME_OVERHEAD + 1 || frame.byteLength > receive.chunkSize + ENCRYPTED_FRAME_OVERHEAD) throw new Error("Invalid encrypted file chunk.");
  const nonce = frame.slice(0, 12);
  const ciphertext = frame.slice(12);
  const chunk = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce, additionalData: textEncoder.encode(`${receive.id}:${chunkIndex}`) },
    await receive.key,
    ciphertext,
  );
  const expectedSize = chunkIndex < receive.totalChunks - 1
    ? receive.chunkSize
    : receive.size - receive.chunkSize * (receive.totalChunks - 1);
  if (chunk.byteLength !== expectedSize) throw new Error("The received file chunk has an invalid size.");
  receive.chunks[chunkIndex] = chunk;
  receive.receivedChunks += 1;
  receive.receivedBytes += chunk.byteLength;
  if (Date.now() - receive.lastProgressAt > 200 || receive.receivedChunks === receive.totalChunks) {
    updateTransfer({ id: receive.id, name: receive.name, size: receive.size, bytes: receive.receivedBytes, peerId, direction: "receiving", status: "transferring" });
    receive.lastProgressAt = Date.now();
  }
}
