import Link from "next/link";
import { CreateRoomForm } from "@/components/landing/create-room-form";
import { SiteHeader } from "@/components/ui/site-header";

export default function CreatePage() {
  return (
    <>
      <SiteHeader status="No account needed"><Link className="back-link" href="/">Back</Link></SiteHeader>
      <main className="form-page">
        <section className="form-card">
          <p className="eyebrow">NEW ROOM</p>
          <h1>Create a room</h1>
          <p className="form-intro">Choose a display name, then share the invitation link.</p>
          <CreateRoomForm />
        </section>
      </main>
    </>
  );
}
