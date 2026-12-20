import Link from "next/link";

export default function Home() {
  return (
    <main>
      <header>
        <Link href="/">wormhole</Link>
        <span>No account needed</span>
      </header>
      <section>
        <p>PRIVATE ROOMS · LIVE PRESENCE</p>
        <h1>Files move faster together.</h1>
        <p>Create a room, invite your people, and share files directly between browsers.</p>
        <div>
          <Link href="/create">Create a room</Link>{" "}
          <Link href="/join">Join a room</Link>
        </div>
        <p>Peer-to-peer transfers. Files aren’t stored on our servers.</p>
      </section>
      <footer>Wormhole · Rooms expire after 24 hours</footer>
    </main>
  );
}
