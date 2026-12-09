import { useEffect, useRef, useState } from 'react';

import { finals, type CaptionState } from './captions';

/**
 * Every final line with its time. It follows new lines until the user scrolls
 * up, and follows again once they scroll back to the bottom.
 */
export function TranscriptPanel({ captions, nameOf }: { captions: CaptionState; nameOf: (identity: string) => string }) {
  const lines = finals(captions);
  const list = useRef<HTMLOListElement>(null);
  const [follow, setFollow] = useState(true);
  const [copied, setCopied] = useState(false);
  const last = lines.at(-1)?.key;

  useEffect(() => {
    if (follow && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last, follow]);

  function onScroll() {
    const el = list.current;
    if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  }

  async function copy() {
    const text = lines.map((c) => `[${time(c.startedAt)}] ${nameOf(c.speaker)}: ${c.text}`).join('\n');
    await navigator.clipboard?.writeText(text);
    setCopied(true);
  }

  return (
    <aside className="transcript">
      <h2>
        Transcript <button onClick={() => void copy()} disabled={lines.length === 0}>{copied ? 'Copied' : 'Copy'}</button>
      </h2>
      <ol ref={list} onScroll={onScroll} className="lines">
        {lines.map((c, i) => (
          <li key={c.key}>
            <time>{time(c.startedAt)}</time>{' '}
            {/* A run of lines by the same speaker shows the name once. */}
            {lines[i - 1]?.speaker !== c.speaker && <strong>{nameOf(c.speaker)}</strong>} <span>{c.text}</span>
          </li>
        ))}
      </ol>
      {lines.length === 0 && <p className="hint">Final lines appear here.</p>}
    </aside>
  );
}

function time(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
