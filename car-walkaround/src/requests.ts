// The buyer's requests, as the salesperson's app shows them. The buyer's page
// sends only an id (server/public/index.html has the same list); the text
// comes from here, so a buyer cannot put words on the salesperson's screen.
// Nothing from React Native here, so the tests run it in Node.

export const REQUESTS: Record<string, string> = {
  tires: 'Show the tires',
  interior: 'Show the interior',
  engine: 'Open the engine bay',
  odometer: 'Show the odometer',
  trunk: 'Open the trunk',
  start: 'Start the engine',
};

export type Prompt = { id: number; text: string; from: string; until: number };

/** How long a prompt stays on the screen. */
export const PROMPT_MS = 8000;

/**
 * The prompts on the salesperson's screen, newest first, at most three. A
 * message with an unknown id is dropped; the same request again while it is
 * on the screen only restarts its time.
 */
export class Prompts {
  private list: Prompt[] = [];
  private next = 1;

  add(requestId: string, from: string, now: number): boolean {
    // Own keys only: an id such as __proto__ is not a request.
    if (!Object.prototype.hasOwnProperty.call(REQUESTS, requestId)) return false;
    const text = REQUESTS[requestId];
    this.list = this.list.filter((p) => p.text !== text);
    this.list.unshift({ id: this.next++, text, from, until: now + PROMPT_MS });
    this.list = this.list.slice(0, 3);
    return true;
  }

  /** The prompts still on the screen at `now`. */
  current(now: number): Prompt[] {
    this.list = this.list.filter((p) => p.until > now);
    return this.list;
  }
}

export type Quality = 'excellent' | 'good' | 'poor' | 'lost';

/** The connection indicator: a colour and a word for the salesperson. */
export function indicator(quality: Quality, reconnecting: boolean): { color: string; text: string } {
  if (reconnecting) return { color: '#b3261e', text: 'Reconnecting... walk back towards the showroom' };
  if (quality === 'lost' || quality === 'poor') return { color: '#e8a317', text: 'Weak signal' };
  return { color: '#2e9d4f', text: 'Good signal' };
}
