import { db } from "./db";
import { VAPID_PUBLIC_KEY } from "./push-config";

export const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(s: string) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** Subscribes this device to device notifications. Returns an error message or null. */
export async function enableDevicePush(userId: string, ask: boolean): Promise<string | null> {
  if (!pushSupported()) return "This browser does not support device notifications.";
  if (Notification.permission !== "granted") {
    if (!ask) return "not-granted";
    const p = await Notification.requestPermission();
    if (p !== "granted") return "Notifications were blocked. Allow them in the browser's site settings.";
  }
  try {
    const reg = await navigator.serviceWorker.register("/push-sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
    const j = sub.toJSON();
    await db.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
    const { error } = await db.from("push_subscriptions").insert({ user_id: userId, endpoint: sub.endpoint, p256dh: j.keys?.["p256dh"] ?? "", auth: j.keys?.["auth"] ?? "" });
    if (error && !String(error.message).includes("duplicate")) return error.message;
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not turn on device notifications.";
  }
}
