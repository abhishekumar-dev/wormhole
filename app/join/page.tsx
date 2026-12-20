import Link from "next/link";
import { Suspense } from "react";
import { JoinRoomForm } from "@/components/landing/join-room-form";

export default function JoinPage() {
  return (
    <main>
      <header>
        <Link href="/">wormhole</Link>
        <Link href="/">Back</Link>
      </header>
      <section>
        <p>JOIN A ROOM</p>
        <h1>Enter your room</h1>
        <p>Enter the room code shared by your host.</p>
        <Suspense fallback={<p>Loading…</p>}>
          <JoinRoomForm />
        </Suspense>
      </section>
    </main>
  );
}
