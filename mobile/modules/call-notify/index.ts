import { requireOptionalNativeModule } from "expo";

export type CallAction = { action: "open" | "answer"; callId: string; media: "audio" | "video" };

type CallNotifyNative = {
  setAutoFloatingVideo?(enabled: boolean): Promise<void>;
  addListener(event: "onFloatingVideo", fn: (event: {active: boolean}) => void): { remove(): void };
  enterFloatingVideo?(): Promise<boolean>;
  isFloatingVideo?(): boolean;
  startPlaybackMix?(id: string): Promise<boolean>;
  stopPlaybackMix?(): void;
  enableMessagePreview?(session: string, secret: string): Promise<boolean>;
  setSession(server: string | null, token: string | null): void;
  cancel(callId: string): void;
  /** Newer builds only. */
  show?(callId: string, media: string, caller: string, ringLeftMs: number): void;
  takePendingAction(): CallAction | null;
  clearLockScreen(): void;
  canFullScreen(): boolean;
  checkFullScreenSetup?(): "ready" | "required";
  openFullScreenSettings(): boolean;
  addListener(event: "onCallAction", fn: () => void): { remove(): void };
};

/**
 * Incoming calls shown like a phone call (Android): full screen on a locked phone, Decline / Answer on the
 * notification, a ringtone that keeps ringing. null in Expo Go, on iOS and the web, and in builds made before it existed.
 */
export const CallNotify = requireOptionalNativeModule<CallNotifyNative>("CallNotify");
