'use client';

import { useCallback, useEffect, useState } from 'react';

import { post } from '../types';

type Q = { id: string; text: string; name: string; state: string; votes: number; askedAt: number; answeredAt?: number };

export function Moderate() {
  const [questions, setQuestions] = useState<Q[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const res = await fetch('/api/staff/questions', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as { questions: Q[]; current: string | null };
    setQuestions(data.questions);
    setCurrent(data.current);
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [load]);
  const act = (path: string, body: unknown) => async () => {
    try {
      await post(path, body);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    await load();
  };
  const pending = questions.filter((q) => q.state === 'pending');
  const approved = questions.filter((q) => q.state === 'approved').sort((a, b) => b.votes - a.votes);
  const answered = questions.filter((q) => q.state === 'answered');
  const onScreen = questions.find((q) => q.id === current);

  return (
    <>
      {error && <p role="alert">{error}</p>}
      <p className="controls">
        <span>On screen: {onScreen ? <strong>{onScreen.text}</strong> : <span className="muted">nothing</span>}</span>
        {onScreen && <button onClick={act('/api/staff/show', { id: null })}>Clear</button>}
        <button onClick={act('/api/staff/end', {})}>End the session</button>
      </p>
      <div className="columns">
        <section>
          <h2>Incoming ({pending.length})</h2>
          <ul className="list" id="pending">
            {pending.map((q) => (
              <li key={q.id} data-question={q.id}>
                <span>
                  {q.text} <small className="muted">({q.name})</small>
                </span>
                <button onClick={act('/api/staff/review', { id: q.id, approve: true })}>Approve</button>
                <button onClick={act('/api/staff/review', { id: q.id, approve: false })}>Reject</button>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2>Approved, by votes</h2>
          <ul className="list" id="approved">
            {approved.map((q) => (
              <li key={q.id} data-question={q.id}>
                <span>{q.text}</span>
                <strong>{q.votes}</strong>
                <button onClick={act('/api/staff/show', { id: q.id })}>Put on screen</button>
              </li>
            ))}
          </ul>
          <h2>Answered</h2>
          <ul className="list">
            {answered.map((q) => (
              <li key={q.id}>
                <span>{q.text}</span>
                <small className="muted">{q.answeredAt ? new Date(q.answeredAt).toLocaleTimeString() : ''}</small>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
