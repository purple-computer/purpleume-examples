// The home page: sign-in for interviewers, scheduling and the list.
import { api } from './call.js';

const $ = (id) => document.getElementById(id);
const fail = (err) => ($('error').textContent = err.message);

async function load() {
  $('error').textContent = '';
  let me;
  try {
    me = await api('/api/session');
  } catch {
    $('signed-out').hidden = false;
    $('signed-in').hidden = true;
    return;
  }
  $('signed-out').hidden = true;
  $('signed-in').hidden = false;
  $('me').textContent = me.name;
  const rows = (await api('/api/interviews')).map((i) => {
    const tr = document.createElement('tr');
    const state = i.finishedAt ? 'finished' : i.consentAt ? 'consent given' : 'scheduled';
    for (const text of [i.candidateName, i.position, state]) tr.insertCell().textContent = text;
    const links = tr.insertCell();
    const open = Object.assign(document.createElement('a'), { href: `/interview/${i.id}`, textContent: 'Open' });
    const sum = Object.assign(document.createElement('a'), { href: `/interview/${i.id}/summary`, textContent: 'Summary' });
    links.append(open, ' · ', sum);
    return tr;
  });
  $('interviews').replaceChildren(...rows);
}

$('sign-in-form').onsubmit = (e) => {
  e.preventDefault();
  api('/api/session', 'POST', { name: $('iv-name').value, passcode: $('iv-passcode').value }).then(load, fail);
};
$('sign-out').onclick = () => api('/api/session', 'DELETE').then(load, fail);
$('schedule-form').onsubmit = (e) => {
  e.preventDefault();
  api('/api/interviews', 'POST', { candidateName: $('candidate-name').value, position: $('position').value }).then((r) => {
    $('candidate-link').value = `${location.origin}${r.candidateLink}`;
    $('link-line').hidden = false;
    e.target.reset();
    return load();
  }, fail);
};
$('candidate-link').onfocus = (e) => e.target.select();
load().catch(fail);
