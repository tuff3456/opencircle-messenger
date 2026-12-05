export const GAME_PACKET_SOURCE = "jhp-game";
export const SITE_PACKET_SOURCE = "jhp-site";
export const MAX_GAME_PACKET_BYTES = 32_768;

export type GamePlayer = { id: string; username: string; display_name: string };

export function gamePermissions({ isOwner, isCreator, hasEditGrant }: { isOwner: boolean; isCreator: boolean; hasEditGrant: boolean }) {
  return {
    canEdit: isOwner || isCreator || hasEditGrant,
    canDelete: isOwner || isCreator,
    canManageEditors: isOwner || isCreator,
  };
}

export type GamePacket =
  | { source: typeof GAME_PACKET_SOURCE; type: "ready" }
  | { source: typeof GAME_PACKET_SOURCE; type: "send"; data: unknown; to?: string };

export function parseGamePacket(value: unknown): GamePacket | null {
  if (!value || typeof value !== "object") return null;
  const packet = value as Record<string, unknown>;
  if (packet["source"] !== GAME_PACKET_SOURCE) return null;
  if (packet["type"] === "ready") return { source: GAME_PACKET_SOURCE, type: "ready" };
  if (packet["type"] !== "send" || !("data" in packet)) return null;
  if (packet["to"] !== undefined && (typeof packet["to"] !== "string" || !packet["to"])) return null;
  try {
    const encoded = JSON.stringify(packet["data"]);
    if (encoded === undefined || new Blob([encoded]).size > MAX_GAME_PACKET_BYTES) return null;
  } catch {
    return null;
  }
  return {
    source: GAME_PACKET_SOURCE,
    type: "send",
    data: packet["data"],
    ...(typeof packet["to"] === "string" ? { to: packet["to"] } : {}),
  };
}

export const AI_GAME_PROMPT = `Create (or convert) a polished browser game as ONE self-contained HTML file for the "Multiplayer games" section of Javiers History Project. Return the complete HTML, CSS, and JavaScript in one file. Inline all styles, scripts, images, sounds, and fonts; do not use external assets, CDNs, modules, servers, databases, WebSockets, WebRTC, or a separate multiplayer service. It must work on Chromebooks with keyboard, mouse, and touch controls.

The website supplies rooms, player identity, host selection, presence, and live messaging. The game iframe is sandboxed and has a unique origin. Communicate with the parent only with window.parent.postMessage. Do not access parent.document, localStorage, cookies, camera, microphone, or website accounts.

PROTOCOL (use these exact message shapes):
1. When the game is loaded and listeners are ready, send:
   { source: "jhp-game", type: "ready" }
2. Receive initialization:
   { source: "jhp-site", type: "init", roomId, playerId, hostId, players }
3. Receive updated presence whenever someone joins or leaves:
   { source: "jhp-site", type: "players", hostId, players }
   players is an array of { id, username, display_name }. playerId and hostId are user IDs. The current player is host when playerId === hostId. A room can have fewer players than the game needs, so show a waiting state.
4. Send game data to every OTHER player:
   { source: "jhp-game", type: "send", data: YOUR_JSON_DATA }
   Send to one specific player by adding to: "PLAYER_USER_ID". Messages are not echoed to the sender. Keep each data payload below 32 KB.
5. Receive another player's data:
   { source: "jhp-site", type: "message", from: "PLAYER_USER_ID", data: YOUR_JSON_DATA }
6. Receive connection state:
   { source: "jhp-site", type: "status", status: "connected" | "reconnecting" }

MULTIPLAYER RULES:
- Use the host as the authoritative game simulation. Never trust a sender's claimed identity; use the message's from field.
- Clients send inputs/actions to the host. The host validates actions, updates the authoritative state, and broadcasts a complete state snapshot after every accepted action.
- Include a monotonically increasing revision number in every snapshot. Clients ignore older revisions.
- On a player join, the host must immediately send that player the latest complete snapshot so late joiners synchronize.
- Clearly show local player name, opponent names, whose turn it is, waiting, reconnecting, win/lose/draw, and a restart control. Restart only when the host approves it.
- Handle duplicate actions and out-of-order snapshots safely. Do not depend on message delivery to the sender.
- Use requestAnimationFrame only while animation is needed. Pause simulation when document.hidden is true.
- Keep gameplay playable at 360px width and in fullscreen. Use large touch targets and accessible button labels.

Before returning the file, test mentally with two browsers: host joins first, guest joins second, guest receives the current state, both players alternate valid actions, invalid actions are rejected, refresh/reconnect does not corrupt state, and host departure shows a waiting/closed state. Explain any game-specific limitation in one short comment at the top of the HTML.`;
