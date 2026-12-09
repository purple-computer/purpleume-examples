// The assistant: the Vercel AI SDK writes the answer, the asker's page gets
// it as it is written, and everyone in the room gets the finished answer as a
// message from the server. Server-side only.
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { streamText, type LanguageModel } from 'ai';

import { ANSWER_TOPIC, TYPING_TOPIC, type Answer, type ChatLine } from './chat';
import { ConfigError } from './errors';
import type { Rest } from './purpleume';

const INSTRUCTIONS =
  'You are the assistant in the text chat of a video meeting. Answer the last question in two to five short sentences of plain text, ' +
  'in the language it was asked in. The recent chat is given for context; the people in it are the participants of the meeting.';

/** Said in the room when the model fails or takes too long, so nobody waits for an answer that will not come. */
export const FALLBACK = 'Sorry, I could not answer that just now. Please ask again in a moment.';

/** Most tokens of one answer: a room message holds 4096 bytes, and the route has a time limit on Vercel. */
const MAX_OUTPUT_TOKENS = 400;
const MODEL_TIMEOUT_MS = 25_000;

/**
 * The model, from the OpenAI-style settings that the other AI examples use:
 * any server with /chat/completions (OpenAI, a gateway, Ollama, vLLM, ...).
 * To use another provider package of the AI SDK, return its model here.
 */
export function chatModel(): LanguageModel {
  const model = process.env.OPENAI_CHAT_MODEL;
  if (!model) throw new ConfigError('Set OPENAI_CHAT_MODEL (see .env.example).');
  const provider = createOpenAICompatible({
    name: 'openai-compatible',
    baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    apiKey: process.env.OPENAI_API_KEY || undefined,
  });
  return provider.chatModel(model);
}

export interface Question {
  model: LanguageModel;
  rooms: Rest['rooms'];
  room: string;
  /** Made by the asker's page. */
  id: string;
  askedBy: string;
  question: string;
  /** The last chat lines the asker's page saw, oldest first. */
  context: ChatLine[];
}

/**
 * Answers a question. The returned stream is the answer as the model writes
 * it, for the asker; it ends after the finished answer was sent to the room,
 * so the request lasts until everyone has it.
 */
export function answerInRoom(q: Question): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const send = (topic: string, a: Answer) => q.rooms.sendMessage(q.room, { topic, payload: fit(a) });
  const base = { id: q.id, askedBy: q.askedBy, question: q.question };

  return new ReadableStream({
    async start(controller) {
      // purpleume:excerpt start
      // Everyone sees that the assistant is answering.
      await send(TYPING_TOPIC, { ...base, text: '' }).catch((err) => console.error('typing notice', err));

      let text = '';
      let failed = false;
      const result = streamText({
        model: q.model,
        instructions: INSTRUCTIONS,
        prompt: transcript(q.context, q.askedBy, q.question),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
        onError: ({ error }) => {
          failed = true;
          console.error('model', error);
        },
      });
      try {
        // The asker reads the answer as it is written.
        for await (const chunk of result.textStream) {
          text += chunk;
          controller.enqueue(encoder.encode(chunk));
        }
      } catch (err) {
        failed = true;
        console.error('model', err);
      }
      if (failed || !text.trim()) text = FALLBACK;

      // The finished answer goes to everyone, from the server: pages trust
      // the topic "assistant" only on messages without `from`.
      await send(ANSWER_TOPIC, { ...base, text, failed: failed || undefined }).catch((err) => console.error('answer', err));
      // purpleume:excerpt end
      controller.close();
    },
  });
}

/** The recent chat and the question as one prompt. */
export function transcript(context: ChatLine[], askedBy: string, question: string): string {
  const lines = context.map((l) => `${l.name}: ${l.text}`).join('\n');
  return `${lines ? `Recent chat:\n${lines}\n\n` : ''}Question from ${askedBy}: ${question}`;
}

/** The payload as JSON, shortened to fit in a room message (4096 bytes of UTF-8). */
export function fit(a: Answer, maxBytes = 4000): string {
  let payload = JSON.stringify(a);
  let text = a.text;
  while (Buffer.byteLength(payload) > maxBytes && text.length > 0) {
    text = text.slice(0, Math.floor(text.length * 0.9));
    payload = JSON.stringify({ ...a, text: `${text}...` });
  }
  return payload;
}
