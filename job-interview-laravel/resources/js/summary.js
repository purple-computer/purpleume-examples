// Every interviewer's scores and notes, and the recording. Panel members only:
// the route answers 401 without the session.
import { api } from './call.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
const id = location.pathname.split('/')[2];

const s = await api(`/api/interviews/${id}/summary`).catch((err) => {
  document.querySelector('main').textContent = err.message;
  throw err;
});
document.title = $('title').textContent = `Summary: ${s.candidateName}`;
$('when').textContent = `${s.position} · ${s.finishedAt ? `finished ${new Date(s.finishedAt).toUTCString()}` : 'not finished'}`;
for (const card of s.cards) $('head').append(el('th', card.name));
for (const c of s.criteria) {
  const tr = document.createElement('tr');
  tr.append(el('td', c), el('td', String(s.totals[c].average ?? '-')), ...s.cards.map((card) => el('td', String(card.scores[c] ?? '-'))));
  $('rows').append(tr);
}
for (const card of s.cards) {
  const section = document.createElement('section');
  const notes = el('p', card.notes || '-');
  notes.style.whiteSpace = 'pre-wrap';
  section.append(el('h3', card.name), notes);
  $('notes').append(section);
}
$('recording').textContent =
  `${s.consentAt ? `Consent given ${new Date(s.consentAt).toUTCString()}.` : 'No consent.'} State: ${s.recording.state}.` + (s.recording.error ? ` ${s.recording.error}` : '');
for (const f of s.recording.files) $('files').append(el('li', `${f} (in recordings/${s.room}/ on the recorder)`));
