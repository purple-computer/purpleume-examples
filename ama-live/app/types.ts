export type PublicQuestion = { id: string; text: string; name: string; votes: number; state: string };
export type Board = { approved: PublicQuestion[]; current: PublicQuestion | null };

export async function post(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((data.error as string) ?? `The server answered ${res.status}.`);
  return data;
}
