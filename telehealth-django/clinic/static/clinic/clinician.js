// The clinician's visit page: Join, then the call. End visit is a plain form
// post: the server marks the visit finished and closes the room.
import { describe, joinVisit, tokenFrom } from './call.js';

const $ = (selector) => document.querySelector(selector);
const id = JSON.parse($('#appointment-id').textContent);
const show = (text) => { $('#status').textContent = text; };

$('#join').addEventListener('click', async () => {
  $('#join').disabled = true;
  show('Connecting...');
  try {
    await joinVisit(tokenFrom(`/api/appointments/${id}/token/`), (text) => show(text));
    $('#join').hidden = true;
    show('In the visit.');
  } catch (err) {
    $('#join').disabled = false;
    show(`Could not join: ${describe(err)}`);
  }
});

show('Press Join when you are ready.');
$('#join').disabled = false; // the SDK has loaded
