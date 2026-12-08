const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
let passcode = '';

// The passcode goes in a header, never in the URL. A custom header also means
// another site cannot make this browser press the buttons.
async function call(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { authorization: `Bearer ${passcode}` } });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}
const pretty = (value) => JSON.stringify(value, null, 2);

$('open').onsubmit = async (e) => {
  e.preventDefault();
  passcode = new FormData(e.target).get('passcode');
  try {
    const { settings, presets } = await call('/api/settings');
    $('settings').textContent = pretty(settings);
    $('names').replaceChildren(...presets.map((name) => new Option(name, name)));
    $('main').hidden = false;
    show('');
  } catch (err) {
    show(String(err.message || err));
  }
};

$('preset').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const { changes } = await call(`/api/presets/${encodeURIComponent($('names').value)}/changes`);
    const none = Object.keys(changes).length === 0;
    $('changes').textContent = none ? 'No changes: the settings already match this preset.' : pretty(changes);
    $('apply').disabled = none;
  } catch (err) {
    show(String(err.message || err));
  }
};

$('apply').onclick = async () => {
  const name = $('names').value;
  // The change applies to rooms in progress within seconds.
  if (!confirm(`Apply ${name} to every room of the project now?`)) return;
  $('apply').disabled = true;
  try {
    const { changes, settings } = await call(`/api/presets/${encodeURIComponent(name)}/apply`, { method: 'POST' });
    $('settings').textContent = pretty(settings);
    $('changes').textContent = '';
    show(`Applied ${name}: ${Object.keys(changes).join(', ') || 'nothing to change'}.`);
  } catch (err) {
    show(String(err.message || err));
  }
};
