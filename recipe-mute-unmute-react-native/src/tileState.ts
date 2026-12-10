// What a tile and a button show about one person's tracks, from their
// publications. Kept apart from the views so it can be tested without a room.

/** The part of a publication this file reads. */
export interface PublicationLike {
  readonly muted: boolean;
}

export interface TileState {
  /** The microphone is muted, or not published at all. */
  micOff: boolean;
  /** The camera is muted, not published, or not received yet. */
  cameraOff: boolean;
  initials: string;
  /** What TalkBack and VoiceOver say for the tile. */
  label: string;
}

/** `hasVideo` is false until the camera track is received. */
export function tileState(
  name: string,
  mic: PublicationLike | undefined,
  camera: PublicationLike | undefined,
  hasVideo = true,
): TileState {
  const micOff = mic?.muted ?? true;
  const cameraOff = (camera?.muted ?? true) || !hasVideo;
  return {
    micOff,
    cameraOff,
    initials: initialsOf(name),
    label: `${name}, microphone ${micOff ? 'off' : 'on'}, camera ${cameraOff ? 'off' : 'on'}`,
  };
}

/** Up to two letters: "Ada Lovelace" -> "AL", "ada" -> "A". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  const letters = words.map((w) => String.fromCodePoint(w.codePointAt(0)!).toUpperCase()).join('');
  return letters || '?';
}

/**
 * Your own button for one source. `byServer`: a host muted it through the
 * server; only the server can lift that, so the button explains instead of
 * trying.
 */
export function ownButton(source: string, muted: boolean, byServer: boolean): { label: string; canToggle: boolean } {
  if (byServer) return { label: `Host muted your ${source}`, canToggle: false };
  return { label: muted ? `Turn ${source} on` : `Turn ${source} off`, canToggle: true };
}

/**
 * The camera while the app is in the background. iOS and Android stop the
 * capture there, and the others would see the last picture frozen; muting
 * shows them a camera-off tile instead. Only a camera that was on is muted,
 * and only that one is turned on again on return.
 */
export class BackgroundCamera {
  private mutedByUs = false;

  /** Whether to mute now. `camera` is your camera publication, if any. */
  toBackground(camera: { mutedByPublisher: boolean } | undefined): boolean {
    this.mutedByUs = camera !== undefined && !camera.mutedByPublisher;
    return this.mutedByUs;
  }

  /** Whether to unmute now. */
  toForeground(): boolean {
    const again = this.mutedByUs;
    this.mutedByUs = false;
    return again;
  }
}
