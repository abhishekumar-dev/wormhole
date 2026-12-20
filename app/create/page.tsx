import Link from "next/link";
import { CreateRoomForm } from "@/components/landing/create-room-form";

export default function CreatePage() {
  return (
    <main>
      <header>
        <Link href="/">wormhole</Link>
        <Link href="/">Back</Link>
      </header>
      <section>
        <p>NEW ROOM</p>
        <h1>Create a room</h1>
        <p>Choose a display name, then share the invitation link.</p>
        <CreateRoomForm />
      </section>
    </main>
  );
}
