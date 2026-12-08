import { memo } from 'react';
import { type ParticipantState, VideoTrack } from '@purpleume/react';

export type Source = 'microphone' | 'camera';

/** The role the token server put in the participant's metadata. Display only. */
export function roleOf(p: ParticipantState): string | undefined {
  try {
    return (JSON.parse(p.metadata ?? '{}') as { role?: string }).role;
  } catch {
    return undefined;
  }
}

export interface TileProps {
  participant: ParticipantState;
  /** Show the host's menu on this tile. */
  hostMenu?: boolean;
  /** Sources the host muted on this tile, so the menu can lift them. */
  heldByHost?: readonly Source[];
  onHostMute?: (identity: string, source: Source, muted: boolean) => void;
}

// A participant who changed is a new object, so memo draws a tile again only
// when that person changed (a trackMuted for someone else leaves it alone).
export const Tile = memo(function Tile({ participant: p, hostMenu, heldByHost = [], onHostMute }: TileProps) {
  const name = p.name || p.identity;
  // No microphone published counts as muted too.
  const audioMuted = !p.microphone || p.microphone.muted;
  const videoMuted = !p.camera || p.camera.muted;

  return (
    <figure className="tile" data-identity={p.identity}>
      {videoMuted ? (
        <div className="avatar" aria-label={`${name}, video off`}>
          {[...name][0]?.toUpperCase()}
        </div>
      ) : (
        <VideoTrack track={p.camera} />
      )}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {roleOf(p) === 'host' && <span className="badge">Host</span>}
        {audioMuted && <span className="badge muted">Muted</span>}
        {videoMuted && <span className="badge">Video off</span>}
      </figcaption>
      {hostMenu && !p.isLocal && onHostMute && (
        <div className="host-menu">
          {(['microphone', 'camera'] as const).map((source) =>
            heldByHost.includes(source) ? (
              <button key={source} onClick={() => onHostMute(p.identity, source, false)}>
                Allow {source}
              </button>
            ) : (
              <button key={source} onClick={() => onHostMute(p.identity, source, true)}>
                {source === 'microphone' ? 'Mute microphone' : 'Turn camera off'}
              </button>
            ),
          )}
        </div>
      )}
    </figure>
  );
});
