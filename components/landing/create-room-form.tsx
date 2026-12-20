"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { createRoom, joinRoom } from "@/lib/rooms";

export function CreateRoomForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const room = await createRoom();
      await joinRoom(room.roomId, name.trim() || "Guest");
      router.push(`/room/${room.roomId}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create a room.");
      setLoading(false);
    }
  }

  return (
    <form className="stack-form" onSubmit={handleCreate}>
      <label htmlFor="display-name">Your name <span>optional</span></label>
      <input
        className="text-input"
        id="display-name"
        maxLength={40}
        placeholder="e.g. Alex"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button className="button button-primary" type="submit" disabled={loading}>
        {loading ? <LoaderCircle size={18} /> : <>Create a room <ArrowRight size={17} /></>}
      </button>
      <p className="form-note">No account needed. Share the room code to invite people.</p>
    </form>
  );
}
