import { latest, type CaptionState } from './captions';

/** The last two segments over the bottom of the video, with the speaker's name. */
export function CaptionBar({ captions, nameOf }: { captions: CaptionState; nameOf: (identity: string) => string }) {
  const lines = latest(captions, 2);
  if (lines.length === 0) return null;
  return (
    <div className="caption-bar" aria-live="polite">
      {lines.map((c) => (
        <p key={c.key} className={c.final ? 'final' : 'partial'}>
          <strong>{nameOf(c.speaker)}</strong>
          {c.language && <span className="lang">{c.language}</span>} {/* Text as React children, never as HTML. */}
          <span>{c.text}</span>
        </p>
      ))}
    </div>
  );
}
