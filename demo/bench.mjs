// Times one spoken turn against the language model and the speech server, the
// way a voice agent uses them: node demo/bench.mjs [at the same time] [rounds]
// Prints the median and the slowest of each step in milliseconds.
const url = process.env.DEMO_AI_URL;
const headers = { authorization: 'Bearer ' + process.env.DEMO_AI_KEY };
const [many, rounds] = [Number(process.argv[2] || 1), Number(process.argv[3] || 5)];
const QUESTIONS = ['What can I cook with eggs and tomatoes?', 'How do I say good morning in French?', 'Why is the sky blue?', 'Tell me one fact about Amsterdam.'];
const json = (path, body) => fetch(url + path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const speak = async (input) => {
  const r = await json('/audio/speech', { model: 'kokoro', voice: 'af_heart', input, response_format: 'wav' });
  if (!r.ok) throw new Error('speech ' + r.status);
  return r.arrayBuffer();
};
const wavs = await Promise.all(QUESTIONS.map(speak));

async function turn(i) {
  const t = performance.now();
  const form = new FormData();
  form.set('model', 'whisper-large-v3-turbo');
  form.set('file', new Blob([wavs[i % wavs.length]], { type: 'audio/wav' }), 'a.wav');
  const heard = (await (await fetch(url + '/audio/transcriptions', { method: 'POST', headers, body: form })).json()).text;
  const t1 = performance.now();
  const r = await json('/chat/completions', {
    model: 'qwen4-35b-a3b', stream: true, max_tokens: 200, chat_template_kwargs: { enable_thinking: false },
    messages: [{ role: 'system', content: 'You talk with someone on a call. Answer in one or two short sentences.' }, { role: 'user', content: heard }],
  });
  if (!r.ok) throw new Error('chat ' + r.status + (await r.text()).slice(0, 200));
  let text = '', first = 0, sentence = 0, spoken = 0, buffer = '', tokens = 0;
  const decoder = new TextDecoder();
  let speech;
  for await (const chunk of r.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const l of lines) {
      if (!l.startsWith('data: {')) continue;
      const d = JSON.parse(l.slice(6)).choices?.[0]?.delta?.content;
      if (!d) continue;
      first ||= performance.now();
      text += d;
      tokens++;
      if (!sentence && /[.!?]\s|[.!?]$/.test(text)) {
        sentence = performance.now();
        speech = speak(text).then(() => (spoken = performance.now()));
      }
    }
  }
  const end = performance.now();
  await (speech ||= speak(text).then(() => (spoken = performance.now())));
  return { stt: t1 - t, firstToken: first - t1, firstSentence: (sentence || end) - t1, reply: spoken - t, tokensPerSecond: (tokens / (end - first)) * 1000, heard, text };
}
const all = [];
for (let r = 0; r < rounds; r++) all.push(...(await Promise.all(Array.from({ length: many }, (_, i) => turn(r + i)))));
const out = { atOnce: many, turns: all.length };
for (const k of ['stt', 'firstToken', 'firstSentence', 'reply', 'tokensPerSecond']) {
  const v = all.map((x) => x[k]).sort((a, b) => a - b);
  out[k] = { median: Math.round(v[v.length >> 1]), [k === 'tokensPerSecond' ? 'lowest' : 'slowest']: Math.round(k === 'tokensPerSecond' ? v[0] : v.at(-1)) };
}
console.log(JSON.stringify(out), '\n' + all[0].heard, '->', all[0].text);
