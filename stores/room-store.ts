import { create } from "zustand";
import type { OnlineParticipant } from "@/types/events";

export type Participant = OnlineParticipant;

export type RoomConnection = "connecting" | "connected" | "reconnecting" | "disconnected";

type RoomStore = {
  participants: Participant[];
  connection: RoomConnection;
  peerKeyRevision: number;
  setParticipants: (participants: Participant[]) => void;
  setConnection: (connection: RoomConnection) => void;
  bumpPeerKeyRevision: () => void;
};

export const useRoomStore = create<RoomStore>((set) => ({
  participants: [],
  connection: "connecting",
  peerKeyRevision: 0,
  setParticipants: (participants) => set({ participants }),
  setConnection: (connection) => set({ connection }),
  bumpPeerKeyRevision: () => set((state) => ({ peerKeyRevision: state.peerKeyRevision + 1 })),
}));
