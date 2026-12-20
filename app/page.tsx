import Link from "next/link";
import Image from "next/image";
import { Suspense } from "react";
import { JoinRoomForm } from "@/components/landing/join-room-form";
import { SiteHeader } from "@/components/ui/site-header";

export default function Home() {
  return (
    <>
      <SiteHeader status="No account needed" />
      <main className="hero">
        <Image className="hero-logo" src="/wormhole-logo.png" width={720} height={226} alt="Wormhole" priority />
        <h1 className="sr-only">Files move faster together.</h1>
        <p className="lead">Files move faster together. Make a room, invite your people, and send files straight between browsers.</p>
        <p className="fine">Peer-to-peer transfers. Files aren’t stored on our servers.</p>
        <div className="actions">
          <Link className="button button-primary" href="/create">Create a room <span aria-hidden="true">↗</span></Link>
          <Suspense fallback={<div className="join-placeholder">Loading room form…</div>}>
            <JoinRoomForm compact />
          </Suspense>
        </div>
        <div className="facts" aria-label="How Wormhole works">
          <article className="fact"><strong>Direct</strong><span>Files go from device to device, never to a server.</span></article>
          <article className="fact"><strong>Your call</strong><span>Every incoming file asks you to accept or reject.</span></article>
          <article className="fact"><strong>Short-lived</strong><span>Rooms expire after 24 hours.</span></article>
        </div>
      </main>
      <footer className="site-footer">Wormhole · Files move faster together.</footer>
    </>
  );
}
