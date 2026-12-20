"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ClientRoomEvent, RtcSignal, ServerRoomEvent } from "@/types/events";
import type { RoomCredentials } from "@/lib/rooms";
import { roomSocketUrl } from "@/lib/rooms";
import { useRoomStore } from "@/stores/room-store";

type SignalListener = (from: string, signal: RtcSignal) => void;

export function useRoomSocket(roomId: string, credentials: RoomCredentials | null) {
  const socketRef = useRef<WebSocket | null>(null);
  const signalListenerRef = useRef<SignalListener | null>(null);
  const sendQueue = useRef<ClientRoomEvent[]>([]);
  const setConnection = useRoomStore((state) => state.setConnection);
  const setParticipants = useRoomStore((state) => state.setParticipants);
  const bumpPeerKeyRevision = useRoomStore((state) => state.bumpPeerKeyRevision);

  useEffect(() => {
    if (!credentials) {
      setConnection("disconnected");
      return;
    }

    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
    let openTimer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    setConnection("connecting");

    const connect = () => {
      if (stopped) return;
      const socket = new WebSocket(roomSocketUrl(roomId, credentials));
      socketRef.current = socket;
      let lastAcknowledgedAt = Date.now();
      openTimer = setTimeout(() => {
        if (socket.readyState === WebSocket.CONNECTING) socket.close();
      }, 12_000);

      socket.addEventListener("open", () => {
        if (stopped || socketRef.current !== socket) {
          socket.close(1000, "Stale connection");
          return;
        }
        if (openTimer) clearTimeout(openTimer);
        attempts = 0;
        setConnection("connected");
        for (const message of sendQueue.current.splice(0)) socket.send(JSON.stringify(message));
        heartbeatTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            if (Date.now() - lastAcknowledgedAt > 50_000) {
              socket.close(4000, "Heartbeat timed out");
              return;
            }
            socket.send(JSON.stringify({ type: "heartbeat", eventId: crypto.randomUUID() }));
          }
        }, 20_000);
      });

      socket.addEventListener("message", (event: MessageEvent<string>) => {
        if (stopped || socketRef.current !== socket) return;
        let message: ServerRoomEvent;
        try {
          message = JSON.parse(event.data) as ServerRoomEvent;
        } catch {
          return;
        }
        if (message.type === "heartbeat:ack") {
          lastAcknowledgedAt = Date.now();
        } else if (message.type === "room:sync") {
          setParticipants(message.participants);
        } else if (message.type === "presence:updated") {
          setParticipants(message.participants);
        } else if (message.type === "peer:keys-updated") {
          bumpPeerKeyRevision();
        } else if (message.type === "rtc:signal") {
          signalListenerRef.current?.(message.from, message.signal);
        } else if (message.type === "room:expired") {
          setConnection("disconnected");
          setParticipants([]);
        }
      });

      socket.addEventListener("close", () => {
        if (openTimer) clearTimeout(openTimer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (socketRef.current === socket) socketRef.current = null;
        if (stopped || socketRef.current) return;
        attempts += 1;
        setConnection("reconnecting");
        const baseDelay = Math.min(500 * 2 ** Math.min(attempts - 1, 5), 15_000);
        retryTimer = setTimeout(connect, baseDelay * (0.75 + Math.random() * 0.5));
      });

      socket.addEventListener("error", () => socket.close());
    };

    connect();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (openTimer) clearTimeout(openTimer);
      socketRef.current?.close(1000, "Room view closed");
      socketRef.current = null;
    };
  }, [bumpPeerKeyRevision, credentials, roomId, setConnection, setParticipants]);

  const send = useCallback((message: ClientRoomEvent): boolean => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
      return true;
    }
    if (message.type !== "heartbeat") {
      if (message.type === "file:selected" || message.type === "file:selection-cleared") {
        sendQueue.current = sendQueue.current.filter((item) => item.type !== "file:selected" && item.type !== "file:selection-cleared");
      }
      sendQueue.current.push(message);
      if (sendQueue.current.length > 100) sendQueue.current.shift();
    }
    return false;
  }, []);

  const subscribeSignal = useCallback((listener: SignalListener) => {
    signalListenerRef.current = listener;
    return () => {
      if (signalListenerRef.current === listener) signalListenerRef.current = null;
    };
  }, []);

  return { send, subscribeSignal };
}
