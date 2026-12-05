import { describe, expect, it } from "vitest";
import { GAME_PACKET_SOURCE, MAX_GAME_PACKET_BYTES, gamePermissions, parseGamePacket } from "@/lib/multiplayer";

describe("multiplayer game bridge", () => {
  it("accepts a ready packet from the game", () => {
    expect(parseGamePacket({ source: GAME_PACKET_SOURCE, type: "ready" })).toEqual({ source: GAME_PACKET_SOURCE, type: "ready" });
  });

  it("keeps JSON game data and an optional recipient", () => {
    const packet = parseGamePacket({ source: GAME_PACKET_SOURCE, type: "send", data: { move: 4 }, to: "player-2" });
    expect(packet).toEqual({ source: GAME_PACKET_SOURCE, type: "send", data: { move: 4 }, to: "player-2" });
  });

  it("rejects packets from another source", () => {
    expect(parseGamePacket({ source: "another-site", type: "send", data: { move: 4 } })).toBeNull();
  });

  it("rejects a payload over 32 KB", () => {
    const packet = { source: GAME_PACKET_SOURCE, type: "send", data: "x".repeat(MAX_GAME_PACKET_BYTES + 1) };
    expect(parseGamePacket(packet)).toBeNull();
  });

  it("rejects a missing game payload", () => {
    expect(parseGamePacket({ source: GAME_PACKET_SOURCE, type: "send" })).toBeNull();
  });
});

describe("game edit permissions", () => {
  it("lets creators edit and delete their own game and manage editors", () => {
    expect(gamePermissions({ isOwner: false, isCreator: true, hasEditGrant: false })).toEqual({ canEdit: true, canDelete: true, canManageEditors: true });
  });

  it("lets an explicit editor edit code without deleting the game or managing editors", () => {
    expect(gamePermissions({ isOwner: false, isCreator: false, hasEditGrant: true })).toEqual({ canEdit: true, canDelete: false, canManageEditors: false });
  });

  it("gives an unrelated user no management permissions", () => {
    expect(gamePermissions({ isOwner: false, isCreator: false, hasEditGrant: false })).toEqual({ canEdit: false, canDelete: false, canManageEditors: false });
  });

  it("keeps full control for the site owner", () => {
    expect(gamePermissions({ isOwner: true, isCreator: false, hasEditGrant: false })).toEqual({ canEdit: true, canDelete: true, canManageEditors: true });
  });
});
