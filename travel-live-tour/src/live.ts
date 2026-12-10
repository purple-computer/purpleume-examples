// What the live screens show apart from the video: the chat, the viewers'
// requests, the ticket from a link and the guide's signal. Nothing from
// React Native here, so the tests run it in Node.

/** Tickets sent as links open the app: livetour://ticket#<ticket>. */
export const TICKET_LINK = 'livetour://ticket#';

/** The ticket from a link or from the ticket itself, pasted. Undefined when it cannot be one. */
export function ticketFrom(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  let t = text.replace(/\s+/g, '');
  if (t.startsWith('livetour:')) t = t.includes('#') ? t.slice(t.indexOf('#') + 1) : '';
  try {
    t = decodeURIComponent(t);
  } catch {
    return undefined;
  }
  return /^[\w-]{1,2048}\.[\w-]{43}$/.test(t) ? t : undefined;
}

/** What viewers can ask the guide. Only the id travels; the guide's app shows its own text. */
export const REQUESTS: Record<string, string> = {
  left: 'Turn left',
  right: 'Turn right',
  closer: 'Go closer',
  menu: 'Show the menu',
  again: 'Say that again',
};

export function requestText(id: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(REQUESTS, id) ? REQUESTS[id] : undefined;
}

export type Line = { key: number; who: string; text: string; request?: boolean };

/** The newest lines of the chat, at most `max`; text is one line of at most 200 characters. */
export class ChatLog {
  private lines: Line[] = [];
  private next = 1;
  constructor(private readonly max = 50) {}

  add(who: string, text: string, request = false): Line[] {
    const clean = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!clean) return this.lines;
    this.lines = [...this.lines, { key: this.next++, who, text: clean, request }].slice(-this.max);
    return this.lines;
  }

  get all(): Line[] {
    return this.lines;
  }
}

export type Quality = 'excellent' | 'good' | 'poor' | 'lost';

/** The guide's signal indicator. */
export function signal(quality: Quality, reconnecting: boolean): { color: string; text: string } {
  if (reconnecting) return { color: '#b3261e', text: 'Reconnecting' };
  if (quality === 'poor' || quality === 'lost') return { color: '#e8a317', text: 'Weak signal' };
  return { color: '#2e9d4f', text: 'Live' };
}
