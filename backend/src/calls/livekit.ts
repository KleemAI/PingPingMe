import { networkInterfaces } from "node:os";
import { AccessToken, RoomServiceClient, TrackSource } from "livekit-server-sdk";
import type { User } from "../common/contract";
import { AppError } from "../common/errors";
import { env } from "../config/env";

const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
/**
 * Where phones reach the LiveKit dev server: the address they used for the API when it is this computer's Wi-Fi
 * address, otherwise (USB "localhost", a tunnel link…) this computer's own Wi-Fi address — the phone still has to be
 * on the same Wi-Fi for the call's audio and video.
 */
export function lanHost(hostname: string) {
  if (PRIVATE_V4.test(hostname)) return hostname;
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && PRIVATE_V4.test(a.address)) return a.address;
  }
  return hostname;
}

/** The address the apps connect to: LIVEKIT_URL, or (testing on this computer) the dev server next to the API. */
export const livekitClientUrl = (apiHostname: string) => env.livekitUrl || `ws://${lanHost(apiHostname)}:7880`;

/** One neutral answer for every LiveKit problem: the caller can't fix it, and the details belong in the log. */
export const callsUnavailable = () => new AppError(503, "Calls are unavailable right now");

/** A room token for one signed-in device: short-lived (2 minutes to connect; the connection then stays up). */
export async function roomToken(user: User, sessionId: string, room: string, ttl = "2m") {
  const identity = `${user.id}:${sessionId}`; // one identity per device: the same user on two phones can't kick themselves out
  const at = new AccessToken(env.livekitApiKey, env.livekitApiSecret, {
    identity, name: user.name, ttl, attributes: { userId: user.id, role: user.role },
  });
  // Camera and optional screen video can be enabled by the participant during a voice call.
  at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] });
  return { token: await at.toJwt(), identity };
}

/**
 * The LiveKit server API (rooms and who is in them). It talks HTTP to the same server the apps reach over WebSocket;
 * testing on this computer that is the dev server on 127.0.0.1:7880.
 */
export class LiveKitRooms {
  private client?: RoomServiceClient;
  private clientFor = "";

  private get api() {
    const base = env.livekitUrl ? env.livekitUrl.replace(/^ws/i, "http") : "http://127.0.0.1:7880";
    const key = `${base}|${env.livekitApiKey}`;
    if (!this.client || this.clientFor !== key) {
      // short timeout, no retries: these calls run while a call is being started and the caller is waiting
      this.client = new RoomServiceClient(base, env.livekitApiKey, env.livekitApiSecret, { requestTimeout: 5, failover: false });
      this.clientFor = key;
    }
    return this.client;
  }

  /** Before the first token: a room that closes by itself 60 s after it empties, with a size cap. */
  async create(room: string, maxParticipants: number) {
    if (!env.callsEnabled) throw callsUnavailable();
    try {
      await this.api.createRoom({ name: room, emptyTimeout: 60, departureTimeout: 20, maxParticipants });
    } catch {
      throw callsUnavailable();
    }
  }

  /** Best effort: a room left behind closes by itself after emptyTimeout anyway. */
  async remove(room: string) {
    await this.api.deleteRoom(room).catch(() => {});
  }

  /** Best effort: puts these people's devices out of the room (taken out of the group while its call was going on). */
  async mute(room: string, userId: string) {
    for (const p of await this.api.listParticipants(room)) {
      if (p.identity.split(":")[0] !== userId) continue;
      for (const t of p.tracks) if (t.source === TrackSource.MICROPHONE) {
        await this.api.mutePublishedTrack(room, p.identity, t.sid, true);
      }
    }
  }

  async kick(room: string, userIds: string[]) {
    try {
      const list = await this.api.listParticipants(room);
      for (const p of list) if (userIds.includes(p.identity.split(":")[0])) await this.api.removeParticipant(room, p.identity).catch(() => {});
    } catch {
      // the room is gone or LiveKit didn't answer: nothing to put out
    }
  }

  /** User ids in the room (identity = `userId:sessionId`). null = LiveKit didn't answer (so nothing is concluded). */
  async userIds(room: string): Promise<Set<string> | null> {
    try {
      const list = await this.api.listParticipants(room);
      return new Set(list.map((p) => p.identity.split(":")[0]));
    } catch (e) {
      // the room is gone (closed after it stayed empty) = nobody is in it
      return (e as { code?: string; status?: number }).code === "not_found" || (e as { status?: number }).status === 404 ? new Set() : null;
    }
  }
}
