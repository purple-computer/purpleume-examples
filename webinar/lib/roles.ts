// Shared by the server and the browser: no secrets here.

export type Role = 'presenter' | 'attendee';

/** The identity in the room tells the role, so attendees know whom to send questions to. */
export function identityOf(role: Role, id: string): string {
  return `${role}-${id}`;
}

export function isPresenter(identity: string): boolean {
  return identity.startsWith('presenter-');
}

/** A question an attendee sends to the presenters (topic "question"). */
export interface Question {
  /** Made by the asker's page; with their identity it names the question. */
  id: string;
  text: string;
}

/** A question a presenter put on stage, as the server keeps and sends it (topic "stage"). */
export interface StageQuestion {
  /** `<asker identity>:<question id>` */
  key: string;
  text: string;
  asker: string;
  votes: number;
  at: number;
}

export const MAX_QUESTION = 300;
