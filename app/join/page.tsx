import Link from "next/link";
import { Suspense } from "react";
import { JoinRoomForm } from "@/components/landing/join-room-form";
import { SiteHeader } from "@/components/ui/site-header";

export default function JoinPage() {
  return (
    <>
      <SiteHeader status="No account needed"><Link className="back-link" href="/">Back</Link></SiteHeader>
      <main className="form-page">
        <section className="form-card">
          <p className="eyebrow">JOIN A ROOM</p>
          <h1>Enter your room</h1>
          <p className="form-intro">Enter the room code shared by your host.</p>
          <Suspense fallback={<p>Loading…</p>}><JoinRoomForm /></Suspense>
        </section>
      </main>
    </>
  );
}
