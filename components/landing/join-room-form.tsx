"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { joinRoom } from "@/lib/rooms";

export function JoinRoomForm({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [roomId, setRoomId] = useState(searchParams.get("room") ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleJoin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const code = roomId.trim().toLowerCase().replace(/[^a-f0-9]/g, "");
      await joinRoom(code, "Guest");
      router.push(`/room/${code}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not join this room.");
      setLoading(false);
    }
  }

  return (
    <form className={compact ? "join-form join-form-compact" : "stack-form"} onSubmit={handleJoin}>
      <label className={compact ? "sr-only" : undefined} htmlFor="room-code">Room code</label>
      <input
        id="room-code"
        className={compact ? "join-input" : undefined}
        required
        minLength={32}
        maxLength={32}
        pattern="[a-fA-F0-9]{32}"
        placeholder="Paste the room code"
        value={roomId}
        onChange={(event) => setRoomId(event.target.value)}
      />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button className={compact ? "button button-join" : "button button-primary"} type="submit" disabled={loading}>
        {loading ? <LoaderCircle size={18} /> : <>Join room <ArrowRight size={17} /></>}
      </button>
      {!compact ? <p className="form-note">You’ll join as Guest. The room code is all you need.</p> : null}
    </form>
  );
}
