import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { ArrowLeft, Expand, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { db, supabase } from "@/lib/db";
import { useAuth } from "@/lib/auth";
import { parseGamePacket, SITE_PACKET_SOURCE, type GamePlayer } from "@/lib/multiplayer";
import { useSigned } from "./Media";
import type { GameRoomRecord, MultiplayerGame } from "./MultiplayerGames";

export function GameRoom({ game, room, onLeave }: { game: MultiplayerGame; room: GameRoomRecord; onLeave: () => void }) {
  const { user, profile } = useAuth();
  const me = user!.id;
  const uploadedUrl = useSigned(game.source_type === "upload" ? game.source : null);
  const src = game.source_type === "builtin" ? game.source : null;
  const [gameHtml, setGameHtml] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const playersRef = useRef<GamePlayer[]>([]);
  const hostSeenRef = useRef(false);
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const [players, setPlayers] = useState<GamePlayer[]>([]);
  const [connection, setConnection] = useState("Joining room…");

  useEffect(() => {
    if (game.source_type !== "upload" || !uploadedUrl) return;
    let active = true;
    setGameHtml(null);
    setLoadError(false);
    void fetch(uploadedUrl).then(async response => {
      if (!response.ok) throw new Error("Game download failed");
      const html = await response.text();
      if (active) setGameHtml(html);
    }).catch(() => {
      if (active) setLoadError(true);
    });
    return () => { active = false; };
  }, [game.source_type, uploadedUrl]);

  function post(packet: Record<string, unknown>) {
    iframeRef.current?.contentWindow?.postMessage({ source: SITE_PACKET_SOURCE, ...packet }, "*");
  }

  useEffect(() => {
    let active = true;
    const isHost = room.host_id === me;
    const updatePlayers = (next: GamePlayer[]) => {
      playersRef.current = next;
      setPlayers(next);
      post({ type: "players", hostId: room.host_id, players: next });
    };
    const ch = supabase.channel(`game-room-${room.id}`, {
      config: { broadcast: { self: false }, presence: { key: me } },
    });
    channelRef.current = ch;
    ch.on("broadcast", { event: "game" }, ({ payload }) => {
      if (!payload || payload.roomId !== room.id || typeof payload.from !== "string" || !("data" in payload)) return;
      if (payload.to && payload.to !== me) return;
      post({ type: "message", from: payload.from, data: payload.data });
    });
    ch.on("broadcast", { event: "room-closed" }, ({ payload }) => {
      if (payload?.roomId === room.id && !isHost) {
        toast("The host ended this room");
        onLeaveRef.current();
      }
    });
    ch.on("presence", { event: "sync" }, () => {
      const seen = new Set<string>();
      const next: GamePlayer[] = [];
      for (const entries of Object.values(ch.presenceState())) {
        for (const entry of entries) {
          const presence = entry as Record<string, unknown>;
          const id = presence["user"];
          if (typeof id !== "string" || seen.has(id)) continue;
          seen.add(id);
          next.push({
            id,
            username: typeof presence["username"] === "string" ? presence["username"] : "player",
            display_name: typeof presence["display_name"] === "string" ? presence["display_name"] : "Player",
          });
        }
      }
      const hostPresent = next.some(p => p.id === room.host_id);
      if (hostPresent) hostSeenRef.current = true;
      if (!isHost && hostSeenRef.current && !hostPresent) {
        toast("The host left, so this room closed");
        onLeaveRef.current();
        return;
      }
      updatePlayers(next);
    });
    ch.subscribe(status => {
      if (!active) return;
      if (status === "SUBSCRIBED") {
        setConnection("Connected");
        post({ type: "status", status: "connected" });
        void ch.track({ user: me, username: profile?.username ?? "player", display_name: profile?.display_name ?? "Player" });
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setConnection("Reconnecting…");
        post({ type: "status", status: "reconnecting" });
      }
    });
    void db.rpc("join_game_room", { _room: room.id }).then(({ error }: { error: Error | null }) => {
      if (!error) return;
      if (active) {
        toast.error(error.message);
        onLeaveRef.current();
      }
    });
    return () => {
      active = false;
      channelRef.current = null;
      void supabase.removeChannel(ch);
      void db.rpc("leave_game_room", { _room: room.id });
    };
  }, [room.id, room.host_id, me, profile?.username, profile?.display_name]);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const packet = parseGamePacket(event.data);
      if (!packet) return;
      if (packet.type === "ready") {
        post({
          type: "init",
          roomId: room.id,
          playerId: me,
          hostId: room.host_id,
          players: playersRef.current,
        });
        post({ type: "status", status: connection === "Connected" ? "connected" : "reconnecting" });
        return;
      }
      void channelRef.current?.send({
        type: "broadcast",
        event: "game",
        payload: { roomId: room.id, from: me, ...(packet.to ? { to: packet.to } : {}), data: packet.data },
      });
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [room.id, room.host_id, me, connection]);

  async function endRoom() {
    await channelRef.current?.send({ type: "broadcast", event: "room-closed", payload: { roomId: room.id } });
    const { error } = await db.from("game_rooms").delete().eq("id", room.id);
    if (error) toast.error(error.message);
    onLeave();
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button variant="ghost" size="icon" onClick={onLeave} aria-label="Leave room"><ArrowLeft className="size-4" /></Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-bold">{room.name}</h2>
          <p className="truncate text-xs text-muted-foreground">{game.title} · {connection}</p>
        </div>
        <span className="flex items-center gap-1 text-xs text-muted-foreground"><Users className="size-4" />{players.length}/{game.max_players}</span>
        <Button size="sm" variant="outline" onClick={() => void frameRef.current?.requestFullscreen?.()}><Expand className="size-4" />Fullscreen</Button>
        {room.host_id === me ? <Button size="sm" variant="destructive" onClick={() => void endRoom()}>End room</Button>
          : <Button size="sm" variant="secondary" onClick={onLeave}>Leave</Button>}
      </header>
      <div ref={frameRef} className="relative flex-1 bg-background">
        {loadError ? <div className="grid h-full place-items-center p-6 text-center text-muted-foreground">This game file could not be loaded. Leave the room and try again.</div>
          : src || gameHtml ? <iframe
            ref={iframeRef}
            title={`${game.title} multiplayer game`}
            src={src ?? undefined}
            srcDoc={gameHtml ?? undefined}
            className="size-full border-0"
            sandbox="allow-scripts allow-forms allow-pointer-lock"
            allow="autoplay; fullscreen; gamepad"
            allowFullScreen
          /> : <div className="grid h-full place-items-center text-muted-foreground">Loading game…</div>}
      </div>
    </div>
  );
}
