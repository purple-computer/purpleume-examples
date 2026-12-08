// The display name typed on the join page, kept for this tab only. It is a
// label for the others, not a credential: the server decides the identity.
const KEY = 'purpleume-example-name';

export function savedName(): string {
  return sessionStorage.getItem(KEY) ?? '';
}

export function saveName(name: string): void {
  sessionStorage.setItem(KEY, name);
}
