// Reads the saved summaries. Everything is put on the page as text, never as
// HTML: the answers are the candidates' own words.
const $ = (id) => document.getElementById(id);

function el(tag, text) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}

function showInterview(record) {
  const box = el('article');
  const when = new Date((record.finished_at ?? 0) * 1000).toLocaleString();
  box.append(el('h2', `${record.candidate} (${when})${record.incomplete ? ', left before the end' : ''}`));
  if (record.summary) box.append(el('p', record.summary));
  const list = el('dl');
  for (const { question, answer, notes } of record.answers ?? []) {
    list.append(el('dt', question), el('dd', answer || '(no answer)'));
    if (notes) list.append(el('dd', `Notes: ${notes}`));
  }
  box.append(list);
  if (record.follow_up?.length) {
    box.append(el('h3', 'Ask in the next round'));
    const ul = el('ul');
    for (const q of record.follow_up) ul.append(el('li', q));
    box.append(ul);
  }
  $('interviews').append(box);
}

$('open').onsubmit = async (e) => {
  e.preventDefault();
  $('interviews').replaceChildren();
  const res = await fetch('/api/summaries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value }),
  });
  const body = await res.json();
  if (!res.ok) { $('status').textContent = body.error; return; }
  $('status').textContent = `${body.job}: ${body.interviews.length} interview(s)`;
  body.interviews.forEach(showInterview);
};
