// A stand-in for Stripe, so that visitors can try the paid samples without a
// card. It answers the few API calls the samples make, shows a page with one
// button in place of Checkout, and sends the sample a signed webhook. No
// request leaves the demo host and nothing is ever charged.
import http from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';

const id = (p) => p + '_demo' + randomBytes(9).toString('hex');

/** "a[b]" keys of a form, for one prefix: { b: value }. */
export function group(form, prefix) {
  const out = {};
  for (const [k, v] of form) if (k.startsWith(prefix + '[') && k.endsWith(']') && !k.slice(prefix.length + 1, -1).includes('[')) out[k.slice(prefix.length + 1, -1)] = v;
  return out;
}

export function signStripe(body, secret, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** The total of the line items of a Checkout form. */
export function total(form) {
  let sum = 0;
  for (let i = 0; i < 50 && form.has(`line_items[${i}][quantity]`); i++) sum += Number(form.get(`line_items[${i}][quantity]`)) * Number(form.get(`line_items[${i}][price_data][unit_amount]`) || 0);
  return sum;
}

export class Payments {
  /** sessionOf(ip) gives the demo session of a container address, or null. */
  constructor({ secret, sessionOf }) {
    Object.assign(this, { secret, sessionOf, all: new Map() });
  }

  api() {
    return http.createServer(async (req, res) => {
      const s = this.sessionOf(String(req.socket.remoteAddress).replace('::ffff:', ''));
      let raw = '';
      for await (const c of req) if ((raw += c).length > 100000) return res.destroy();
      const send = (status, v) => res.writeHead(status, { 'content-type': 'application/json', 'request-id': id('req') }).end(JSON.stringify(v));
      if (!s) return send(403, { error: { type: 'invalid_request_error', message: 'not a demo session' } });
      const form = new URLSearchParams(raw);
      const path = req.url.split('?')[0];
      if (req.method === 'POST' && path === '/v1/checkout/sessions') return send(200, this.#checkout(s, form));
      const m = /^\/v1\/(checkout\/sessions|payment_intents)\/([\w-]+)(?:\/(capture|cancel|expire))?$/.exec(path);
      const pay = m && [...this.all.values()].find((p) => p.key === s.key && (p.session.id === m[2] || p.intent.id === m[2]));
      if (!pay) return send(404, { error: { type: 'invalid_request_error', message: 'The demo has a stand-in for Stripe with checkout and capture only.' } });
      if (m[3] === 'capture') Object.assign(pay.intent, { status: 'succeeded', amount_received: Number(form.get('amount_to_capture') || pay.intent.amount), amount_capturable: 0 });
      if (m[3] === 'cancel') Object.assign(pay.intent, { status: 'canceled', amount_capturable: 0 });
      if (m[3] === 'expire') pay.session.status = 'expired';
      send(200, m[1] === 'payment_intents' ? pay.intent : pay.session);
    });
  }

  #checkout(s, form) {
    const amount = total(form);
    const currency = form.get('line_items[0][price_data][currency]') || 'usd';
    const intent = {
      id: id('pi'), object: 'payment_intent', status: 'requires_payment_method', amount, amount_capturable: 0, amount_received: 0, currency,
      capture_method: form.get('payment_intent_data[capture_method]') || 'automatic', metadata: group(form, 'payment_intent_data[metadata]'), livemode: false,
    };
    const session = {
      id: id('cs_test'), object: 'checkout.session', mode: form.get('mode') || 'payment', status: 'open', payment_status: 'unpaid', amount_total: amount, currency,
      client_reference_id: form.get('client_reference_id'), metadata: group(form, 'metadata'), payment_intent: null, livemode: false,
      success_url: form.get('success_url'), cancel_url: form.get('cancel_url'), expires_at: Number(form.get('expires_at')) || Math.floor(Date.now() / 1000) + 1800,
    };
    const token = randomBytes(12).toString('hex');
    session.url = `https://${s.host}/__demo/pay/${token}`;
    this.all.set(token, { key: s.key, session, intent, at: Date.now() });
    for (const [k, v] of this.all) if (Date.now() - v.at > 3600000) this.all.delete(k);
    return session;
  }

  find(token, key) {
    const p = this.all.get(token);
    return p && p.key === key ? p : null;
  }

  /** Pays: sends the webhooks to the sample and returns where to go next. */
  async pay(p, s, path) {
    if (p.session.status === 'open') {
      const hold = p.intent.capture_method === 'manual';
      Object.assign(p.intent, hold ? { status: 'requires_capture', amount_capturable: p.intent.amount } : { status: 'succeeded', amount_received: p.intent.amount });
      Object.assign(p.session, { status: 'complete', payment_status: hold ? 'unpaid' : 'paid', payment_intent: p.intent.id, customer_details: { email: 'visitor@example.com', name: 'Demo visitor' } });
      await this.#send(s, path, hold ? 'payment_intent.amount_capturable_updated' : 'payment_intent.succeeded', p.intent);
      await this.#send(s, path, 'checkout.session.completed', p.session);
    }
    return p.session.success_url.replace('{CHECKOUT_SESSION_ID}', p.session.id);
  }

  #send(s, path, type, object) {
    const body = JSON.stringify({ id: id('evt'), object: 'event', type, created: Math.floor(Date.now() / 1000), livemode: false, data: { object } });
    return fetch(`http://${s.ip}:${s.port}${path}`, {
      method: 'POST', body, signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripe(body, this.secret) },
    }).catch((e) => console.error('stripe webhook', String(e)));
  }
}
