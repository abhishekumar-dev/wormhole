# Wormhole

Wormhole is a room-based file sharing app. Guests join with a room code and exchange files without accounts.

## Development

Use pnpm from the repository root:

```bash
pnpm install
pnpm dev
pnpm worker:dev
```

The Next.js app runs at `http://localhost:3000`. The Cloudflare Worker runs at `http://localhost:8787` when started with Wrangler.

Useful project commands:

```bash
pnpm build
pnpm lint
pnpm typecheck
pnpm worker:migrate
pnpm worker:deploy
```

Deploy the Next.js frontend to its own Cloudflare Worker, pointing it at the deployed room API:

```bash
NEXT_PUBLIC_WORKER_API_URL=https://wormhole-worker.abhishekumar2468-bd2.workers.dev pnpm web:deploy
```

The frontend deploy URL is printed by Wrangler and uses the `wormhole-web` Workers subdomain.

## Worker configuration

`wrangler.jsonc` binds one SQLite-backed `RoomDurableObject` per room and a D1 database for room-code hashes, participant capability hashes, and public peer-encryption keys. The room code is a cryptographically random 128-bit room ID and the only value a guest needs to enter. Private participant capabilities are minted after joining and validated in the Durable Object for WebSocket connections, avoiding a D1 lookup on each reconnect. File bytes are intended to travel directly between browsers and are not stored by Wormhole.

The current Worker supports room creation, code-only joins, Durable Object WebSockets and live presence, file-selection activity, heartbeats, room expiration, targeted WebRTC signaling, and D1 peer public-key exchange. A selected file is offered to each connected guest; bytes transfer only after that guest accepts. Browsers send encrypted WebRTC data-channel chunks with backpressure and progress. D1 public keys are used to derive an AES-GCM key per peer; private keys stay in browser IndexedDB. Received files are held as browser blobs and offered as local downloads, with a 512 MiB per-file limit. No file bytes are sent through the Worker or saved by Wormhole.

Run `pnpm worker:migrate` when applying new D1 migrations to the deployed database. The D1 database and initial schema are already provisioned in the authenticated Cloudflare account.

Do not put Cloudflare credentials or participant capabilities in client environment variables. The UI has no project stylesheet; Inter is loaded through `next/font`. No TURN relay is configured, so restrictive NATs or firewalls can block direct peer connections. This design does not require an R2 bucket or R2 subscription.
