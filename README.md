# 🌀 Wormhole

### File sharing, without the middleman.

Wormhole is a room-based, peer-to-peer file-sharing application that lets people exchange files directly through their browsers. No cloud uploads. No unnecessary storage. Just create a room, invite others, and share.

Users join using a unique room code, see who's online, and decide whether to accept incoming file transfers. Files travel directly between connected browsers using WebRTC, while Cloudflare powers room management, presence and connection signaling.

**Your files travel directly. Your server never needs to store them.**

---

## ✨ Features

- **Room-Based Sharing:** Create a room and invite others using a unique room code.
- **Peer-to-Peer Transfers:** Send files directly between browsers using WebRTC.
- **Live Room Presence:** See who's currently online in your room.
- **Transfer Approval:** Receivers can accept or reject incoming file requests.
- **Real-Time Progress:** Monitor file transfer progress as files arrive.
- **Download Speed:** View the current download speed during transfers.
- **No Server-Side File Storage:** Files aren't uploaded to or stored on Wormhole's servers.
- **Browser-Based:** Share files without requiring a dedicated application installation.

---

## 🚀 How It Works

1. **Create a Room** – A user creates a room and receives a unique room code.
2. **Join the Room** – Other users enter the code to join.
3. **Discover Peers** – Participants can see who is currently online.
4. **Initiate Transfer** – A sender selects a file and sends a transfer request.
5. **Accept or Reject** – The receiver decides whether to accept the incoming file.
6. **Transfer Directly** – Once accepted, the file travels directly between the connected browsers.
7. **Track Progress** – Both participants can monitor the transfer as it happens.

---

## 🏗️ Architecture

Wormhole uses a hybrid architecture that combines Cloudflare's serverless infrastructure with browser-to-browser communication.

### Technology Stack

| Technology | Purpose |
|---|---|
| WebRTC | Direct peer-to-peer file transfer |
| Cloudflare Workers | Backend logic and request handling |
| Durable Objects | Room management, live presence and signaling coordination |
| Cloudflare D1 | Room data and key-exchange-related information |

### System Overview

```text
             USER A
          (Sender Browser)
                 |
                 |
          Cloudflare Workers
                 |
          Durable Objects
          /              \
     Room A              Room B
          \              /
           D1 Database
                 |
          Signaling Exchange
                 |
          WebRTC Connection
                 |
          Direct File Transfer
                 |
             USER B
         (Receiver Browser)
```

**Important:** The Cloudflare components coordinate room membership and connection establishment. The actual file contents travel over the peer-to-peer connection rather than through the application backend.

---

## 🔐 Security & Privacy

Privacy is a fundamental part of Wormhole's design.

- **Encrypted Communication:** WebRTC Data Channels use DTLS to encrypt data during transmission.
- **Direct Transfers:** File contents are transferred between browsers instead of being uploaded to a central storage server.
- **Receiver Consent:** Incoming transfers require receiver approval.
- **Room-Based Access:** Users join through unique room codes.
- **Minimal File Handling:** Wormhole's backend coordinates connections without needing to process or store transferred files.

> Note: Encrypted transport does not automatically guarantee peer identity verification. Room authentication, key exchange and signaling security must also be implemented correctly.

---

## 💡 Why Wormhole?

Traditional file-sharing platforms often rely on uploading files to remote servers before another person can download them.

Wormhole takes a different approach.

Instead of acting as a storage platform, it acts as a meeting point where users can discover each other and establish direct connections.

| Traditional File Sharing | Wormhole |
|---|---|
| Upload files to a server | Direct browser-to-browser transfer |
| Server-side file storage may be required | No server-side file storage |
| Sharing links or attachments | Join using a room code |
| Limited transfer visibility | Live transfer progress and speed |
| Sender uploads, receiver downloads | Direct peer-to-peer exchange |

---

## 🎯 Use Cases

- **Students:** Exchange assignments, notes, presentations and project files.
- **Developers:** Share source code, build files and development resources.
- **Designers:** Exchange graphics, images and creative assets.
- **Content Creators:** Transfer videos, audio and large media files.
- **Hackathons:** Share project resources and collaborate during events.
- **Remote Teams:** Exchange files without relying on a shared cloud storage platform.

---

## 🛠️ Getting Started

Wormhole is designed to run in the browser, with Cloudflare Workers powering its backend.

To run the project locally, clone the repository:

```bash
git clone <YOUR_REPOSITORY_URL>
cd wormhole
```

Install the project dependencies using the package manager configured in the repository.

Configure the required Cloudflare bindings and environment variables, including Workers, Durable Objects and D1.

Start the local development server using the project's configured development command.

*Refer to the repository's configuration files for the exact installation, environment setup and deployment commands.*

---

## 🗺️ Future Scope

- Password-protected rooms.
- QR-code-based room joining.
- Multiple simultaneous file transfers.
- Folder sharing.
- Improved transfer recovery and reconnection.
- Peer identity verification.
- More detailed transfer history and analytics.
- Improved support for large file transfers.



<div align="center">

### 🌀 WORMHOLE

**No uploads. No middleman. Just sharing.**

*Connect. Transfer. Done.*

</div>
