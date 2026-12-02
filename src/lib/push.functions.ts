import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Sends device notifications for any recently created inbox rows not yet pushed.
export const pushPending = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendWebPush } = await import("./push.server");
    const since = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { data: rows } = await supabaseAdmin.from("notifications").select("id,user_id,title,body,conversation_id").is("pushed_at", null).gte("created_at", since).limit(200);
    if (!rows?.length) return { sent: 0 };
    await supabaseAdmin.from("notifications").update({ pushed_at: new Date().toISOString() }).in("id", rows.map((r) => r.id));
    const { data: subs } = await supabaseAdmin.from("push_subscriptions").select("*").in("user_id", [...new Set(rows.map((r) => r.user_id))]);
    let sent = 0;
    await Promise.all(rows.flatMap((r) => (subs ?? []).filter((s) => s.user_id === r.user_id && s.p256dh && s.auth).map(async (s) => {
      try {
        const status = await sendWebPush(s, { title: r.title, body: r.body, conversation_id: r.conversation_id, tag: r.id });
        if (status === 404 || status === 410) await supabaseAdmin.from("push_subscriptions").delete().eq("id", s.id);
        else if (status < 300) sent++;
        else console.error("push failed", status);
      } catch (e) { console.error("push error", e); }
    })));
    return { sent };
  });
