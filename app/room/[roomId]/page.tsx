import { Suspense } from "react";
import { RoomClient } from "@/components/room/room-client";

export default function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  return (
    <Suspense fallback={<p className="room-loading">Opening room…</p>}>
      {params.then(({ roomId }) => <RoomClient roomId={roomId} />)}
    </Suspense>
  );
}
