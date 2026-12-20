import { z } from "zod";

export const rtcSignalSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("offer"), sdp: z.string().min(1).max(64_000) }),
  z.object({ type: z.literal("answer"), sdp: z.string().min(1).max(64_000) }),
  z.object({
    type: z.literal("candidate"),
    candidate: z.string().max(4_096),
    sdpMid: z.string().max(128).nullable().optional(),
    sdpMLineIndex: z.number().int().min(0).max(256).nullable().optional(),
    usernameFragment: z.string().max(256).nullable().optional(),
  }),
]);

export const clientRoomEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heartbeat"), eventId: z.string().max(80).optional() }),
  z.object({
    type: z.literal("rtc:signal"),
    eventId: z.string().min(1).max(80),
    to: z.string().regex(/^[a-f0-9]{32}$/),
    signal: rtcSignalSchema,
  }),
  z.object({
    type: z.literal("file:selected"),
    eventId: z.string().min(1).max(80),
    file: z.object({
      name: z.string().min(1).max(120),
      size: z.number().int().nonnegative(),
      type: z.string().max(120),
    }),
  }),
  z.object({ type: z.literal("file:selection-cleared"), eventId: z.string().min(1).max(80) }),
]);

export const peerPublicKeySchema = z.object({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: z.string().min(40).max(50),
  y: z.string().min(40).max(50),
  ext: z.boolean().optional(),
  key_ops: z.array(z.string()).optional(),
  alg: z.string().optional(),
});

export type PeerPublicKey = z.infer<typeof peerPublicKeySchema>;
export type RtcSignal = z.infer<typeof rtcSignalSchema>;

export type ClientRoomEvent = z.infer<typeof clientRoomEventSchema>;

export type SelectedFile = {
  name: string;
  size: number;
  type: string;
  selectedAt: number;
};

export type SharedFile = {
  fileId: string;
  participantId: string;
  name: string;
  size: number;
  type: string;
  attachedAt: number;
};

export type OnlineParticipant = {
  participantId: string;
  name: string;
  selectedFile: SelectedFile | null;
  attachedFiles: SharedFile[];
};

export type ServerRoomEvent =
  | {
      type: "room:sync";
      participants: OnlineParticipant[];
    }
  | { type: "presence:updated"; participants: OnlineParticipant[] }
  | { type: "peer:keys-updated" }
  | { type: "rtc:signal"; from: string; signal: RtcSignal }
  | { type: "heartbeat:ack"; at: number }
  | { type: "room:expired" }
  | { type: "error"; message: string };
