'use client';

import { useEffect, useState } from 'react';
import type { ModerationSettings } from '@purpleume/server';

import { ACTIONS, CATEGORIES } from '@/lib/categories';

import { api } from './api';

/**
 * The project's moderation settings (GET and PATCH /v1/moderation/settings).
 * Save sends only the fields that were changed.
 */
export function Settings() {
  const [saved, setSaved] = useState<ModerationSettings | null>(null);
  const [draft, setDraft] = useState<ModerationSettings | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    void api<ModerationSettings>('/api/settings').then((a) => {
      if (!a.ok) return setError(a.error);
      setSaved(a.body);
      setDraft(a.body);
    });
  }, []);

  if (error && !draft) return <p role="alert">{error}</p>;
  if (!draft || !saved) return <p>Loading...</p>;

  const set = (change: Partial<ModerationSettings>) => {
    setDraft({ ...draft, ...change });
    setNote('');
  };
  const patch = changes(saved, draft);

  async function save(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError('');
    const a = await api<ModerationSettings>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) });
    if (!a.ok) return setError(a.error);
    setSaved(a.body);
    setDraft(a.body);
    setNote('Saved. Rooms in progress follow the new settings within seconds.');
  }

  const sources = draft.sources ?? ['camera', 'screen'];

  return (
    <form className="settings" onSubmit={save}>
      <fieldset>
        <legend>Moderation</legend>
        <label>
          <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Moderate video by default (<code>enabled</code>)
        </label>
        <label>
          Frames (<code>mode</code>){' '}
          <select value={draft.mode ?? 'auto'} onChange={(e) => set({ mode: e.target.value as 'auto' | 'fixed' })}>
            <option value="auto">auto: one frame every 1 to 5 seconds</option>
            <option value="fixed">fixed: one frame every second (paid plans)</option>
          </select>
        </label>
        <label>
          Sources{' '}
          {(['camera', 'screen'] as const).map((s) => (
            <label key={s} style={{ display: 'inline' }}>
              <input
                type="checkbox"
                checked={sources.includes(s)}
                onChange={(e) => set({ sources: e.target.checked ? [...sources, s] : sources.filter((x) => x !== s) })}
              />{' '}
              {s}{' '}
            </label>
          ))}
        </label>
        <label>
          While video cannot be analysed (<code>failMode</code>){' '}
          <select value={draft.failMode} onChange={(e) => set({ failMode: e.target.value as 'open' | 'closed' })}>
            <option value="open">open: video keeps flowing, unchecked</option>
            <option value="closed">closed: moderated video is held back</option>
          </select>
        </label>
      </fieldset>

      <fieldset>
        <legend>Per category</legend>
        <table>
          <thead>
            <tr>
              <th>Category</th>
              <th>Action</th>
              <th>Threshold (0.5 to 0.99)</th>
            </tr>
          </thead>
          <tbody>
            {CATEGORIES.map((c) => (
              <tr key={c}>
                <td>{c}</td>
                <td>
                  <select aria-label={`action for ${c}`} value={draft.actions[c] ?? 'notify'} onChange={(e) => set({ actions: { ...draft.actions, [c]: e.target.value } })}>
                    {ACTIONS.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`threshold for ${c}`}
                    type="number"
                    min={0.5}
                    max={0.99}
                    step={0.01}
                    value={draft.thresholds?.[c] ?? 0.8}
                    onChange={(e) => set({ thresholds: { ...draft.thresholds, [c]: Number(e.target.value) } })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </fieldset>

      <fieldset>
        <legend>Tokens and processing</legend>
        <label>
          <input type="checkbox" checked={draft.allowTokenOverride} onChange={(e) => set({ allowTokenOverride: e.target.checked })} /> A token can turn moderation off for its
          participant (<code>allowTokenOverride</code>)
        </label>
        <label>
          <input type="checkbox" checked={draft.allowRemoteProcessing} onChange={(e) => set({ allowRemoteProcessing: e.target.checked })} /> Frames may be analysed in
          another region (<code>allowRemoteProcessing</code>)
        </label>
        <label>
          <input
            type="checkbox"
            checked={draft.allowExternalProcessing ?? true}
            onChange={(e) => set({ allowExternalProcessing: e.target.checked })}
          />{' '}
          Suspicious frames may go to the external second stage (<code>allowExternalProcessing</code>)
        </label>
        <p className="note">
          <code>allowDistillation</code>: {String(draft.allowDistillation ?? false)}. Not offered on customer traffic yet, so the console does not change it.
        </p>
      </fieldset>

      <p className="actions">
        <button disabled={Object.keys(patch).length === 0}>Save</button>
        <button type="button" disabled={Object.keys(patch).length === 0} onClick={() => setDraft(saved)}>
          Undo changes
        </button>
      </p>
      {error && <p role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
    </form>
  );
}

/** The fields of `draft` that differ from `saved`; in actions and thresholds, only the categories that differ. */
function changes(saved: ModerationSettings, draft: ModerationSettings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ['enabled', 'mode', 'failMode', 'allowTokenOverride', 'allowRemoteProcessing', 'allowExternalProcessing'] as const) {
    if (draft[key] !== saved[key]) out[key] = draft[key];
  }
  if (JSON.stringify([...(draft.sources ?? [])].sort()) !== JSON.stringify([...(saved.sources ?? [])].sort())) out.sources = draft.sources;
  for (const key of ['actions', 'thresholds'] as const) {
    const changed: Record<string, unknown> = {};
    for (const c of CATEGORIES) if (draft[key]?.[c] !== saved[key]?.[c]) changed[c] = draft[key]?.[c];
    if (Object.keys(changed).length) out[key] = changed;
  }
  return out;
}
