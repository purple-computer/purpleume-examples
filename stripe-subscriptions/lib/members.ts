// Members and their subscription, as the Stripe webhooks last reported it.
// The app never asks Stripe on a page view or a token request: it reads this.
import { randomUUID } from 'node:crypto';

import type { Kv } from './kv';

export type Plan = 'member' | 'speaker';

export interface Member {
  /** The participant identity in the live room, member-<uuid>. */
  id: string;
  email: string;
  customerId?: string;
  subscriptionId?: string;
  /** Stripe's subscription status: active, trialing, past_due, canceled, ... */
  status?: string;
  plan?: Plan;
  /** When the webhook last changed it (Stripe's event time, seconds). */
  updated?: number;
}

/** Only these statuses open the live room. */
export const hasAccess = (m: Member | null): m is Member & { plan: Plan } => !!m && (m.status === 'active' || m.status === 'trialing') && !!m.plan;

export function cleanEmail(value: unknown): string {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email) ? email : '';
}

export async function memberByEmail(kv: Kv, email: string): Promise<Member> {
  const id = await kv.get<string>(`email:${email}`);
  const found = id ? await kv.get<Member>(`member:${id}`) : null;
  if (found) return found;
  const member: Member = { id: `member-${randomUUID()}`, email };
  await kv.set(`member:${member.id}`, member);
  await kv.set(`email:${email}`, member.id);
  return member;
}

export async function getMember(kv: Kv, id: string): Promise<Member | null> {
  return kv.get<Member>(`member:${id}`);
}

export async function saveMember(kv: Kv, member: Member): Promise<void> {
  await kv.set(`member:${member.id}`, member);
  if (member.customerId) await kv.set(`customer:${member.customerId}`, member.id);
}

export async function memberOfCustomer(kv: Kv, customerId: string): Promise<Member | null> {
  const id = await kv.get<string>(`customer:${customerId}`);
  return id ? getMember(kv, id) : null;
}

/** The plan of a Stripe price id: the speaker price, or the member price. */
export function planOfPrice(priceId: string | undefined): Plan | undefined {
  if (!priceId) return undefined;
  if (priceId === process.env.STRIPE_PRICE_SPEAKER) return 'speaker';
  if (priceId === process.env.STRIPE_PRICE_MEMBER) return 'member';
  return undefined;
}
