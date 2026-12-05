import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Bookmark, Heart, Maximize, MessageCircle, Send, Trash2, Upload, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { db, uploadFile, type Profile } from "@/lib/db";
import { useAuth } from "@/lib/auth";
import { pushPending } from "@/lib/push.functions";
import { Avatar, useSigned } from "./Media";
import { UserPicker } from "./UserPicker";
import { useApp } from "./AppContext";

export const APPS_URL = "https://s3.amazonaws.com/cleverlearning/study";
export type Section = { id: string; title: string; url: string; icon: string; color: string; subtitle: string; position: number };
export type Space = { kind: "apps" } | { kind: "vms" } | { kind: "games" } | { kind: "section"; section: Section };

export function FrameView({ title, url, onBack, backAlways = false }: { title: string; url: string; onBack: () => void; backAlways?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Button variant="ghost" size="icon" className={backAlways ? "" : "md:hidden"} onClick={onBack} aria-label="Back"><ArrowLeft className="size-4" /></Button>
        <h2 className="flex-1 truncate font-bold">{title}</h2>
        <Button size="sm" variant="outline" onClick={() => window.open(url, "_blank", "noopener")}><ExternalLink className="size-4" />New tab</Button>
        <Button size="sm" onClick={() => void box.current?.requestFullscreen?.()}><Maximize className="size-4" />Fullscreen</Button>
      </header>
      <div ref={box} className="flex-1 bg-background">
        <iframe title={title} src={url} className="size-full border-0" allow="fullscreen; autoplay; clipboard-write; microphone; camera" allowFullScreen />
      </div>
    </div>
  );
}

export function SectionsManager({ open, onClose, sections, onChanged }: { open: boolean; onClose: () => void; sections: Section[]; onChanged: () => void }) {
  const { user } = useAuth();
  const blank = { title: "", url: "", icon: "🔗", color: "#6366f1", subtitle: "" };
  const [f, setF] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    let url = f.url.trim(); if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try { new URL(url); } catch { return void toast.error("Enter a valid link"); }
    if (!f.title.trim()) return void toast.error("Give the section a name");
    const row = { ...f, title: f.title.trim(), url };
    const { error } = editing ? await db.from("site_sections").update(row).eq("id", editing)
      : await db.from("site_sections").insert({ ...row, created_by: user!.id, position: sections.length });
    if (error) return void toast.error(error.message);
    setF(blank); setEditing(null); onChanged(); toast.success("Section saved");
  }
  async function move(s: Section, dir: number) {
    const i = sections.findIndex(x => x.id === s.id); const o = sections[i + dir]; if (!o) return;
    await db.from("site_sections").update({ position: o.position }).eq("id", s.id);
    await db.from("site_sections").update({ position: s.position }).eq("id", o.id);
    onChanged();
  }
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Website sections</DialogTitle></DialogHeader>
        <form onSubmit={save} className="space-y-2">
          <Input placeholder="Name shown in the list" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
          <Input placeholder="Link, e.g. https://example.com" value={f.url} onChange={e => setF({ ...f, url: e.target.value })} />
          <Input placeholder="Short description (optional)" value={f.subtitle} onChange={e => setF({ ...f, subtitle: e.target.value })} />
          <div className="flex gap-2">
            <Input className="w-20 text-center text-lg" maxLength={4} aria-label="Icon" value={f.icon} onChange={e => setF({ ...f, icon: e.target.value })} />
            <label className="flex items-center gap-2 text-sm">Color <input type="color" value={f.color} onChange={e => setF({ ...f, color: e.target.value })} /></label>
            <Button type="submit" className="ml-auto">{editing ? "Save changes" : "Add section"}</Button>
            {editing && <Button type="button" variant="ghost" onClick={() => { setEditing(null); setF(blank); }}>Cancel</Button>}
          </div>
        </form>
        <div className="divide-y divide-border">
          {sections.map((s, i) => (
            <div key={s.id} className="flex items-center gap-2 py-2">
              <div className="size-9 shrink-0 rounded-full grid place-items-center text-lg" style={{ background: s.color }}>{s.icon}</div>
              <div className="min-w-0 flex-1"><p className="truncate font-semibold">{s.title}</p><p className="truncate text-xs text-muted-foreground">{s.url}</p></div>
              <Button size="icon" variant="ghost" disabled={i === 0} onClick={() => move(s, -1)} aria-label="Move up">↑</Button>
              <Button size="icon" variant="ghost" disabled={i === sections.length - 1} onClick={() => move(s, 1)} aria-label="Move down">↓</Button>
              <Button size="sm" variant="outline" onClick={() => { setEditing(s.id); setF({ title: s.title, url: s.url, icon: s.icon, color: s.color, subtitle: s.subtitle }); }}>Edit</Button>
              <Button size="icon" variant="ghost" aria-label="Delete section" onClick={async () => { if (!confirm(`Delete "${s.title}"?`)) return; await db.from("site_sections").delete().eq("id", s.id); onChanged(); }}><Trash2 className="size-4" /></Button>
            </div>
          ))}
          {!sections.length && <p className="py-4 text-sm text-muted-foreground">No sections yet.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Video = { id: string; author_id: string; video_path: string; caption: string; created_at: string; profiles: Profile | null };

export function VmsScroll({ onBack }: { onBack: () => void }) {
  const { user, isAdmin } = useAuth();
  const me = user!.id;
  const [videos, setVideos] = useState<Video[]>([]);
  const [likes, setLikes] = useState<{ video_id: string; user_id: string }[]>([]);
  const [saves, setSaves] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [view, setView] = useState<"all" | "saved">("all");
  const [upload, setUpload] = useState(false);
  const [comments, setComments] = useState<Video | null>(null);
  const [share, setShare] = useState<Video | null>(null);
  const load = useCallback(async () => {
    const { data } = await db.from("videos").select("*, profiles(*)").order("created_at", { ascending: false }).limit(100);
    const vs: Video[] = data ?? []; setVideos(vs);
    const ids = vs.map(v => v.id);
    if (!ids.length) return;
    const [{ data: l }, { data: s }, { data: c }] = await Promise.all([
      db.from("video_likes").select("video_id,user_id").in("video_id", ids),
      db.from("video_saves").select("video_id").eq("user_id", me),
      db.from("video_comments").select("video_id").in("video_id", ids),
    ]);
    setLikes(l ?? []); setSaves((s ?? []).map((x: { video_id: string }) => x.video_id));
    const cc: Record<string, number> = {}; (c ?? []).forEach((x: { video_id: string }) => { cc[x.video_id] = (cc[x.video_id] ?? 0) + 1; }); setCounts(cc);
  }, [me]);
  useEffect(() => { void load(); }, [load]);
  const shown = view === "saved" ? videos.filter(v => saves.includes(v.id)) : videos;
  async function toggleLike(v: Video) {
    const liked = likes.some(l => l.video_id === v.id && l.user_id === me);
    setLikes(ls => liked ? ls.filter(l => !(l.video_id === v.id && l.user_id === me)) : [...ls, { video_id: v.id, user_id: me }]);
    const { error } = liked ? await db.from("video_likes").delete().eq("video_id", v.id).eq("user_id", me) : await db.from("video_likes").insert({ video_id: v.id, user_id: me });
    if (error) { toast.error(error.message); void load(); }
  }
  async function toggleSave(v: Video) {
    const saved = saves.includes(v.id);
    setSaves(s => saved ? s.filter(x => x !== v.id) : [...s, v.id]);
    const { error } = saved ? await db.from("video_saves").delete().eq("video_id", v.id).eq("user_id", me) : await db.from("video_saves").insert({ video_id: v.id, user_id: me });
    if (error) { toast.error(error.message); void load(); } else if (!saved) toast.success("Saved");
  }
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Back"><ArrowLeft className="size-4" /></Button>
        <h2 className="flex-1 truncate font-bold">VMS video scroll</h2>
        <div className="flex rounded-md bg-muted p-0.5 text-xs font-semibold">
          {(["all", "saved"] as const).map(t => <button key={t} onClick={() => setView(t)} className={`rounded px-2 py-1 ${view === t ? "bg-background" : "text-muted-foreground"}`}>{t === "all" ? "For you" : "Saved"}</button>)}
        </div>
        <Button size="sm" onClick={() => setUpload(true)}><Upload className="size-4" />Upload</Button>
      </header>
      <div className="flex-1 snap-y snap-mandatory overflow-y-auto bg-black">
        {shown.map(v => {
          const n = likes.filter(l => l.video_id === v.id).length;
          const liked = likes.some(l => l.video_id === v.id && l.user_id === me);
          return (
            <div key={v.id} className="relative h-full snap-start snap-always grid place-items-center">
              <ScrollVideo path={v.video_path} />
              <div className="absolute bottom-4 left-4 right-20 text-white drop-shadow">
                <p className="font-bold">@{v.profiles?.username ?? "user"}</p>
                {v.caption && <p className="text-sm whitespace-pre-wrap">{v.caption}</p>}
              </div>
              <div className="absolute bottom-4 right-3 flex flex-col items-center gap-4 text-white">
                <Avatar path={v.profiles?.avatar_url} name={v.profiles?.display_name ?? "?"} />
                <SideBtn label={String(n)} onClick={() => toggleLike(v)} title="Like"><Heart className={`size-7 ${liked ? "fill-red-500 text-red-500" : ""}`} /></SideBtn>
                <SideBtn label={String(counts[v.id] ?? 0)} onClick={() => setComments(v)} title="Comments"><MessageCircle className="size-7" /></SideBtn>
                <SideBtn label={saves.includes(v.id) ? "Saved" : "Save"} onClick={() => toggleSave(v)} title="Save"><Bookmark className={`size-7 ${saves.includes(v.id) ? "fill-yellow-400 text-yellow-400" : ""}`} /></SideBtn>
                <SideBtn label="Share" onClick={() => setShare(v)} title="Share to a DM"><Send className="size-7" /></SideBtn>
                {(v.author_id === me || isAdmin) && <SideBtn label="Delete" title="Delete video" onClick={async () => { if (!confirm("Delete this video?")) return; const { error } = await db.from("videos").delete().eq("id", v.id); if (error) toast.error(error.message); else void load(); }}><Trash2 className="size-6" /></SideBtn>}
              </div>
            </div>
          );
        })}
        {!shown.length && <div className="grid h-full place-items-center p-6 text-center text-white/80"><p>{view === "saved" ? "No saved videos yet." : "No videos yet. Be the first to upload one!"}</p></div>}
      </div>
      <UploadDialog open={upload} onClose={() => setUpload(false)} onDone={load} />
      <CommentsDialog video={comments} onClose={() => { setComments(null); void load(); }} />
      <ShareDialog video={share} onClose={() => setShare(null)} />
    </div>
  );
}

function SideBtn({ children, label, onClick, title }: { children: React.ReactNode; label: string; onClick: () => void; title: string }) {
  return <button onClick={onClick} title={title} aria-label={title} className="flex flex-col items-center text-xs font-semibold">{children}<span>{label}</span></button>;
}

function ScrollVideo({ path }: { path: string }) {
  const url = useSigned(path);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) void el.play().catch(() => {}); else el.pause(); }, { threshold: 0.6 });
    io.observe(el); return () => io.disconnect();
  }, [url]);
  if (!url) return <div className="size-16 animate-pulse rounded-full bg-white/20" />;
  return <video ref={ref} src={url} loop playsInline controls className="max-h-full max-w-full" />;
}

function UploadDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return void toast.error("Pick a video");
    if (!file.type.startsWith("video/")) return void toast.error("That file isn't a video");
    setBusy(true);
    try {
      const path = await uploadFile(user!.id, file, file.name);
      const { error } = await db.from("videos").insert({ author_id: user!.id, video_path: path, caption: caption.trim() });
      if (error) throw error;
      toast.success("Video posted"); setFile(null); setCaption(""); onClose(); onDone();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Upload failed"); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent><DialogHeader><DialogTitle>Upload a video</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Input type="file" accept="video/*" onChange={e => setFile(e.target.files?.[0] ?? null)} />
          <Input placeholder="Caption" value={caption} onChange={e => setCaption(e.target.value)} maxLength={300} />
          <Button type="submit" className="w-full" disabled={busy}>{busy ? "Uploading…" : "Post video"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CommentsDialog({ video, onClose }: { video: Video | null; onClose: () => void }) {
  const { user, isAdmin } = useAuth();
  const [rows, setRows] = useState<{ id: string; author_id: string; content: string; created_at: string; profiles: Profile | null }[]>([]);
  const [text, setText] = useState("");
  const load = useCallback(async () => {
    if (!video) return;
    const { data } = await db.from("video_comments").select("*, profiles(*)").eq("video_id", video.id).order("created_at");
    setRows(data ?? []);
  }, [video]);
  useEffect(() => { setRows([]); void load(); }, [load]);
  return (
    <Dialog open={!!video} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>Comments</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {rows.map(r => (
            <div key={r.id} className="flex items-start gap-2">
              <Avatar path={r.profiles?.avatar_url} name={r.profiles?.display_name ?? "?"} className="size-8" />
              <div className="min-w-0 flex-1"><p className="text-sm font-semibold">@{r.profiles?.username}</p><p className="text-sm whitespace-pre-wrap break-words">{r.content}</p></div>
              {(r.author_id === user?.id || isAdmin) && <Button size="icon" variant="ghost" aria-label="Delete comment" onClick={async () => { await db.from("video_comments").delete().eq("id", r.id); void load(); }}><Trash2 className="size-4" /></Button>}
            </div>
          ))}
          {!rows.length && <p className="text-sm text-muted-foreground">No comments yet.</p>}
        </div>
        <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (!text.trim() || !video) return; const { error } = await db.from("video_comments").insert({ video_id: video.id, author_id: user!.id, content: text.trim() }); if (error) toast.error(error.message); else { setText(""); void load(); } }}>
          <Input placeholder="Add a comment" value={text} onChange={e => setText(e.target.value)} maxLength={500} />
          <Button type="submit">Post</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ShareDialog({ video, onClose }: { video: Video | null; onClose: () => void }) {
  const { user } = useAuth();
  const app = useApp();
  const pushNow = useServerFn(pushPending);
  async function sendTo(p: Profile) {
    if (!video) return;
    const { data: convId, error } = await db.rpc("get_or_create_dm", { _other: p.id });
    if (error) return void toast.error(error.message);
    const { error: e2 } = await db.from("messages").insert({ conversation_id: convId, sender_id: user!.id, kind: "video", attachment_url: video.video_path, attachment_name: "VMS video", content: `Shared a VMS video${video.caption ? `: ${video.caption}` : ""}` });
    if (e2) return void toast.error(e2.message);
    void pushNow().catch(() => {});
    toast.success(`Sent to @${p.username}`, { action: { label: "Open chat", onClick: () => app.openConversation(convId) } });
    onClose();
  }
  return (
    <Dialog open={!!video} onOpenChange={(v) => !v && onClose()}>
      <DialogContent><DialogHeader><DialogTitle>Share to a DM</DialogTitle></DialogHeader>
        <UserPicker onPick={sendTo} exclude={user ? [user.id] : []} placeholder="Search who to send it to…" />
      </DialogContent>
    </Dialog>
  );
}
