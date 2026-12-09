// Shared by the server and the browser: no secrets here.

/** People's chat lines, sent by their pages with room.sendMessage. */
export const CHAT_TOPIC = 'chat';
/** The assistant's answers, sent by the server only (no `from`). */
export const ANSWER_TOPIC = 'assistant';
/** "The assistant is answering", sent by the server only (no `from`). */
export const TYPING_TOPIC = 'assistant.typing';

/** A chat line that starts with this asks the assistant. */
export const MENTION = '@assistant';

export const MAX_LINE = 500;
/** Chat lines the asker's page sends along as context. */
export const MAX_CONTEXT = 12;

/** A line in the chat panel, and an item of the context sent to /api/assistant. */
export interface ChatLine {
  name: string;
  text: string;
}

/** The payload of an answer (topic "assistant") and of a typing notice (topic "assistant.typing"). */
export interface Answer {
  /** Made by the asker's page, so that the asker can replace the streamed text with the final one. */
  id: string;
  askedBy: string;
  question: string;
  /** Empty in a typing notice. */
  text: string;
  failed?: boolean;
}

/** The question in a chat line, or null when the line is not for the assistant. */
export function questionIn(line: string): string | null {
  const t = line.trim();
  if (t.slice(0, MENTION.length).toLowerCase() !== MENTION) return null;
  const rest = t.slice(MENTION.length);
  // "@assistantfoo" is not a mention.
  if (rest && !/^[\s,:]/.test(rest)) return null;
  const q = rest.replace(/^[\s,:]+/, '').trim();
  return q || null;
}
