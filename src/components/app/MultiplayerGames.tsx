import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Bot, Copy, Expand, Pencil, Plus, RefreshCw, Trash2, Upload, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { db, uploadFile, type Profile } from "@/lib/db";
import { useAuth } from "@/lib/auth";
import { AI_GAME_PROMPT, gamePermissions } from "@/lib/multiplayer";
import { useSigned } from "./Media";
import { UserPicker } from "./UserPicker";
import { FrameView } from "./Spaces";
import { GameRoom } from "./GameRoom";

export type MultiplayerGame = {
  id: string;
  title: string;
  description: string;
  cover_path: string;
  source_type: "upload" | "link" | "builtin";
  source: string;
  max_players: number;
  created_by: string | null;
  created_at: string;
};
export type GameRoomRecord = { id: string; game_id: string; host_id: string; name: string; status: "open" | "closed"; created_at: string };
type Member = { room_id: string; user_id: string };

export function MultiplayerGames({ onBack }: { onBack: () => void }) {
  const { user, profile } = useAuth();
  const me = user!.id;
  const isOwner = profile?.username === "javierferreira";
  const [games, setGames] = useState<MultiplayerGame[]>([]);
  const [rooms, setRooms] = useState<GameRoomRecord[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [canUpload, setCanUpload] = useState(false);
  const [editableGameIds, setEditableGameIds] = useState<Set<string>>(new Set());
  const [editAccessGame, setEditAccessGame] = useState<MultiplayerGame | null>(null);
  const [selected, setSelected] = useState<MultiplayerGame | null>(null);
  const [room, setRoom] = useState<GameRoomRecord | null>(null);
  const [linked, setLinked] = useState<MultiplayerGame | null>(null);
  const [editor, setEditor] = useState<MultiplayerGame | null | "new">(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [{ data: gameRows }, { data: access }, { data: roomRows }, { data: editAccess }] = await Promise.all([
      db.from("multiplayer_games").select("*").order("created_at"),
      db.from("game_creator_access").select("user_id").eq("user_id", me).maybeSingle(),
      db.from("game_rooms").select("*").eq("status", "open").order("created_at", { ascending: false }),
      db.from("game_edit_access").select("game_id").eq("user_id", me),
    ]);
    setGames(gameRows ?? []);
    setCanUpload(!!access);
    setEditableGameIds(new Set((editAccess ?? []).map((row: { game_id: string }) => row.game_id)));
    const rs: GameRoomRecord[] = roomRows ?? [];
    setRooms(rs);
    const ids = rs.map(r => r.id);
    if (ids.length) {
      const { data } = await db.from("game_room_members").select("room_id,user_id").in("room_id", ids);
      setMembers(data ?? []);
    } else setMembers([]);
  }, [me]);
  useEffect(() => { void load(); }, [load]);

  async function createRoom() {
    if (!selected || !roomName.trim()) return void toast.error("Give your room a name");
    setBusy(true);
    const { data, error } = await db.rpc("create_game_room", { _game: selected.id, _name: roomName.trim() });
    setBusy(false);
    if (error) return void toast.error(error.message);
    const created: GameRoomRecord = { id: data, game_id: selected.id, host_id: me, name: roomName.trim(), status: "open", created_at: new Date().toISOString() };
    setRoom(created);
  }

  async function deleteGame(game: MultiplayerGame) {
    if (!window.confirm(`Delete "${game.title}" and all of its open rooms?`)) return;
    const { error } = await db.from("multiplayer_games").delete().eq("id", game.id);
    if (error) return void toast.error(error.message);
    toast.success("Game deleted");
    setSelected(null);
    void load();
  }

  if (linked) return <FrameView title={linked.title} url={linked.source} onBack={() => setLinked(null)} backAlways />;
  if (room && selected) return <GameRoom key={room.id} game={selected} room={room} onLeave={() => { setRoom(null); void load(); }} />;

  if (selected) {
    const gameRooms = rooms.filter(r => r.game_id === selected.id);
    return (
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Button variant="ghost" size="icon" onClick={() => setSelected(null)} aria-label="Back to games"><ArrowLeft className="size-4" /></Button>
          <div className="min-w-0 flex-1"><h2 className="truncate font-bold">{selected.title}</h2><p className="text-xs text-muted-foreground">Up to {selected.max_players} players · multiplayer through this website</p></div>
          <Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw className="size-4" />Refresh</Button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          <div className="mx-auto max-w-3xl space-y-5">
            <form className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 sm:flex-row" onSubmit={e => { e.preventDefault(); void createRoom(); }}>
              <Input value={roomName} onChange={e => setRoomName(e.target.value)} maxLength={60} placeholder="Name your room" aria-label="Room name" />
              <Button type="submit" disabled={busy}><Plus className="size-4" />{busy ? "Creating…" : "Create room"}</Button>
            </form>
            <section>
              <h3 className="mb-2 text-sm font-bold">Open rooms</h3>
              <div className="space-y-2">
                {gameRooms.map(r => {
                  const count = members.filter(m => m.room_id === r.id).length;
                  const joined = members.some(m => m.room_id === r.id && m.user_id === me);
                  const full = count >= selected.max_players && !joined;
                  return <div key={r.id} className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
                    <div className="min-w-0 flex-1"><p className="truncate font-semibold">{r.name}</p><p className="text-xs text-muted-foreground">{count}/{selected.max_players} players{joined ? " · you're in this room" : ""}</p></div>
                    <Button size="sm" disabled={full} onClick={() => setRoom(r)}>{full ? "Full" : joined ? "Rejoin" : "Join"}</Button>
                  </div>;
                })}
                {!gameRooms.length && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No open rooms. Create one and invite someone to join it here.</p>}
              </div>
            </section>
            <p className="text-sm whitespace-pre-wrap text-muted-foreground">{selected.description}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Back"><ArrowLeft className="size-4" /></Button>
        <div className="min-w-0 flex-1"><h2 className="truncate font-bold">Multiplayer games</h2><p className="text-xs text-muted-foreground">Play together in rooms hosted by this website</p></div>
        <Button size="sm" variant="outline" onClick={() => setPromptOpen(true)}><Bot className="size-4" />AI game prompt</Button>
        {isOwner && <Button size="sm" variant="outline" onClick={() => setAccessOpen(true)}><Users className="size-4" />Upload access</Button>}
        {(isOwner || canUpload) && <Button size="sm" onClick={() => setEditor("new")}><Plus className="size-4" />Add game</Button>}
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {games.map(game => {
            const openCount = rooms.filter(r => r.game_id === game.id).length;
            const ownGame = game.created_by === me;
            const permissions = gamePermissions({ isOwner, isCreator: ownGame, hasEditGrant: editableGameIds.has(game.id) });
            const manageable = permissions.canEdit;
            return <article key={game.id} className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="aspect-video overflow-hidden bg-muted"><GameCover path={game.cover_path} title={game.title} /></div>
              <div className="space-y-3 p-4">
                <div><h3 className="text-xl font-bold">{game.title}</h3><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{game.description}</p></div>
                <p className="text-xs text-muted-foreground">{game.source_type === "link" ? "Linked website" : "Hosted HTML"} · {game.source_type === "link" ? "Opens in this website" : `2–${game.max_players} players · ${openCount} open ${openCount === 1 ? "room" : "rooms"}`}</p>
                <div className="flex flex-wrap gap-2">
                  <Button className="flex-1" onClick={() => game.source_type === "link" ? setLinked(game) : setSelected(game)}>{game.source_type === "link" ? <Expand className="size-4" /> : <Users className="size-4" />}{game.source_type === "link" ? "Play" : "Rooms"}</Button>
                  {manageable && <Button size="icon" variant="outline" aria-label={`Edit ${game.title}`} onClick={() => setEditor(game)}><Pencil className="size-4" /></Button>}
                  {permissions.canManageEditors && <Button size="icon" variant="outline" aria-label={`Manage editors for ${game.title}`} onClick={() => setEditAccessGame(game)}><UserPlus className="size-4" /></Button>}
                  {permissions.canDelete && <Button size="icon" variant="ghost" aria-label={`Delete ${game.title}`} onClick={() => void deleteGame(game)}><Trash2 className="size-4" /></Button>}
                </div>
              </div>
            </article>;
          })}
        </div>
        {!games.length && <div className="grid h-full place-items-center text-center text-muted-foreground"><p>No games yet.{(isOwner || canUpload) ? " Add the first one." : ""}</p></div>}
      </div>
      <GameEditorDialog key={editor === "new" ? "new" : editor?.id ?? "closed"} editor={editor} onClose={() => setEditor(null)} onSaved={async () => { await load(); setEditor(null); }} />
      <PromptDialog open={promptOpen} onClose={() => setPromptOpen(false)} />
      <GameEditorsDialog game={editAccessGame} onClose={() => setEditAccessGame(null)} />
      {isOwner && <AccessDialog open={accessOpen} onClose={() => setAccessOpen(false)} />}
    </div>
  );
}

function GameCover({ path, title }: { path: string; title: string }) {
  const signed = useSigned(path.startsWith("/") ? null : path);
  const url = path.startsWith("/") ? path : signed;
  return url ? <img src={url} alt={`${title} cover`} className="size-full object-cover" /> : <div className="grid h-full place-items-center text-muted-foreground">Loading cover…</div>;
}

function GameEditorDialog({ editor, onClose, onSaved }: { editor: MultiplayerGame | null | "new"; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { user } = useAuth();
  const existing = editor && editor !== "new" ? editor : null;
  const [title, setTitle] = useState(existing?.title ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [maxPlayers, setMaxPlayers] = useState(existing?.max_players ?? 8);
  const [kind, setKind] = useState<"upload" | "link" | "builtin">(existing?.source_type ?? "upload");
  const [url, setUrl] = useState(existing?.source_type === "link" ? existing.source : "");
  const [html, setHtml] = useState<File | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return void toast.error("Give the game a title");
    if (!existing && !cover) return void toast.error("Choose a cover image");
    if (kind === "upload" && !existing && !html) return void toast.error("Choose a self-contained HTML file");
    if (html && (!/\.html?$/i.test(html.name) || html.size > 2 * 1024 * 1024)) return void toast.error("The game must be one .html file no larger than 2 MB");
    if (cover && (!cover.type.startsWith("image/") || cover.size > 5 * 1024 * 1024)) return void toast.error("Cover must be an image no larger than 5 MB");
    let source = existing?.source ?? "";
    if (kind === "link") {
      source = url.trim(); if (!/^https?:\/\//i.test(source)) source = `https://${source}`;
      try { new URL(source); } catch { return void toast.error("Enter a valid game link"); }
    }
    setBusy(true);
    try {
      const coverPath = cover ? await uploadFile(user!.id, cover, cover.name) : existing!.cover_path;
      if (kind === "upload" && html) source = await uploadFile(user!.id, html, html.name);
      const row = { title: title.trim(), description: description.trim(), cover_path: coverPath, source_type: kind, source, max_players: maxPlayers };
      const { error } = existing ? await db.from("multiplayer_games").update(row).eq("id", existing.id)
        : await db.from("multiplayer_games").insert({ ...row, created_by: user!.id });
      if (error) throw error;
      toast.success(existing ? "Game updated" : "Game added");
      await onSaved();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save the game"); }
    finally { setBusy(false); }
  }

  return <Dialog open={!!editor} onOpenChange={open => !open && onClose()}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{existing ? "Edit game" : "Add a multiplayer game"}</DialogTitle></DialogHeader>
      <form onSubmit={save} className="space-y-3">
        <Input placeholder="Game title" value={title} onChange={e => setTitle(e.target.value)} maxLength={80} />
        <Textarea placeholder="How to play" value={description} onChange={e => setDescription(e.target.value)} maxLength={500} />
        <label className="block text-sm font-semibold">Maximum players<Input type="number" min={2} max={32} value={maxPlayers} onChange={e => setMaxPlayers(Math.max(2, Math.min(32, Number(e.target.value))))} /></label>
        {!existing && <label className="block text-sm font-semibold">Game source<select className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3" value={kind} onChange={e => setKind(e.target.value as "upload" | "link")}><option value="upload">Upload HTML — uses this site's multiplayer</option><option value="link">Link — embed another website</option></select></label>}
        {kind === "upload" && <label className="block text-sm font-semibold">Self-contained HTML file<Input type="file" accept=".html,.htm,text/html" onChange={e => setHtml(e.target.files?.[0] ?? null)} /><span className="mt-1 block text-xs font-normal text-muted-foreground">One HTML file, up to 2 MB. {existing ? "Choose a replacement to edit the game's code, or leave empty to keep it." : "Use the AI game prompt so it understands rooms and messages."}</span></label>}
        {kind === "link" && <Input placeholder="https://example.com/game" value={url} onChange={e => setUrl(e.target.value)} />}
        {kind === "builtin" && <p className="text-sm text-muted-foreground">This built-in game stays hosted by the website. You can change its title, instructions, cover, and player limit.</p>}
        <label className="block text-sm font-semibold">Cover image<Input type="file" accept="image/*" onChange={e => setCover(e.target.files?.[0] ?? null)} /><span className="mt-1 block text-xs font-normal text-muted-foreground">A 16:9 image works best. {existing ? "Leave empty to keep the current cover." : ""}</span></label>
        <Button type="submit" className="w-full" disabled={busy}><Upload className="size-4" />{busy ? "Saving…" : existing ? "Save changes" : "Add game"}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}

function PromptDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  async function copy() {
    try { await navigator.clipboard.writeText(AI_GAME_PROMPT); toast.success("Prompt copied"); }
    catch { toast.error("Select the prompt and copy it manually"); }
  }
  return <Dialog open={open} onOpenChange={value => !value && onClose()}>
    <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
      <DialogHeader><DialogTitle>Prompt for an AI game maker</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">Paste this into an AI with your game idea or existing game code. It asks for one HTML file that works with this website's multiplayer rooms.</p>
      <Textarea readOnly value={AI_GAME_PROMPT} className="min-h-0 flex-1 font-mono text-xs" onFocus={e => e.target.select()} />
      <Button onClick={() => void copy()}><Copy className="size-4" />Copy prompt</Button>
    </DialogContent>
  </Dialog>;
}

function AccessDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const [rows, setRows] = useState<{ user_id: string; profiles: Profile | null }[]>([]);
  const load = useCallback(async () => {
    if (!open) return;
    const { data } = await db.from("game_creator_access").select("user_id, profiles!game_creator_access_user_id_fkey(*)").order("created_at");
    setRows(data ?? []);
  }, [open]);
  useEffect(() => { void load(); }, [load]);
  async function grant(p: Profile) {
    const { error } = await db.from("game_creator_access").insert({ user_id: p.id, granted_by: user!.id });
    if (error) return void toast.error(error.message);
    toast.success(`@${p.username} can now add games`); void load();
  }
  return <Dialog open={open} onOpenChange={value => !value && onClose()}>
    <DialogContent className="max-h-[85vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Game upload access</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">These people can add games and always edit or delete their own. To let them edit someone else's game, use that game's Editors button.</p>
      <UserPicker onPick={grant} exclude={[user!.id, ...rows.map(r => r.user_id)]} placeholder="Search for someone to allow…" />
      <div className="divide-y divide-border">
        {rows.map(r => <div key={r.user_id} className="flex items-center gap-2 py-2"><div className="min-w-0 flex-1"><p className="truncate font-semibold">{r.profiles?.display_name ?? "User"}</p><p className="text-xs text-muted-foreground">@{r.profiles?.username ?? "unknown"}</p></div><Button size="sm" variant="outline" onClick={async () => { const { error } = await db.from("game_creator_access").delete().eq("user_id", r.user_id); if (error) toast.error(error.message); else void load(); }}>Remove access</Button></div>)}
        {!rows.length && <p className="py-4 text-sm text-muted-foreground">Only you can add games right now.</p>}
      </div>
    </DialogContent>
  </Dialog>;
}

function GameEditorsDialog({ game, onClose }: { game: MultiplayerGame | null; onClose: () => void }) {
  const { user } = useAuth();
  const [rows, setRows] = useState<{ user_id: string; profiles: Profile | null }[]>([]);
  const load = useCallback(async () => {
    if (!game) return;
    const { data } = await db.from("game_edit_access").select("user_id, profiles!game_edit_access_user_id_fkey(*)").eq("game_id", game.id).order("created_at");
    setRows(data ?? []);
  }, [game]);
  useEffect(() => { setRows([]); void load(); }, [load]);
  async function grant(p: Profile) {
    if (!game) return;
    const { error } = await db.from("game_edit_access").insert({ game_id: game.id, user_id: p.id, granted_by: user!.id });
    if (error) return void toast.error(error.message);
    toast.success(`@${p.username} can now edit ${game.title}`); void load();
  }
  return <Dialog open={!!game} onOpenChange={open => !open && onClose()}>
    <DialogContent className="max-h-[85vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Editors for {game?.title}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">Editors can change the details, cover, link, or uploaded HTML code. They cannot delete the game, transfer ownership, or manage other editors.</p>
      {game && <UserPicker onPick={grant} exclude={[user!.id, ...(game.created_by ? [game.created_by] : []), ...rows.map(r => r.user_id)]} placeholder="Search for someone to add as an editor…" />}
      <div className="divide-y divide-border">
        {rows.map(r => <div key={r.user_id} className="flex items-center gap-2 py-2"><div className="min-w-0 flex-1"><p className="truncate font-semibold">{r.profiles?.display_name ?? "User"}</p><p className="text-xs text-muted-foreground">@{r.profiles?.username ?? "unknown"}</p></div><Button size="sm" variant="outline" onClick={async () => { if (!game) return; const { error } = await db.from("game_edit_access").delete().eq("game_id", game.id).eq("user_id", r.user_id); if (error) toast.error(error.message); else void load(); }}>Remove editor</Button></div>)}
        {!rows.length && <p className="py-4 text-sm text-muted-foreground">No additional editors yet.</p>}
      </div>
    </DialogContent>
  </Dialog>;
}
