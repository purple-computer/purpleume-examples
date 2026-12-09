// The page: the two forms, or the class the session belongs to.
import { $, clearClass, post } from './media.js';
import { startStudent } from './student.js';
import { startTeacher } from './teacher.js';

function show(view) {
  $('loading').hidden = true;
  $('home').hidden = view !== 'home';
  $('class').hidden = view === 'home';
}

function home(why) {
  clearClass();
  $('home-note').textContent = why;
  show('home');
}

function teacher(code) {
  show('class');
  startTeacher(code, home);
}

function student(name) {
  show('class');
  startStudent(name, home);
}

async function submit(form, path, data, done) {
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const res = await post(path, data);
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) {
      $('home-note').textContent = answer.error ?? `The server answered ${res.status}.`;
      return;
    }
    done(answer);
  } finally {
    button.disabled = false;
  }
}

$('code').oninput = (e) => (e.target.value = e.target.value.toUpperCase());
$('join-form').onsubmit = (e) => {
  e.preventDefault();
  const name = $('name').value;
  void submit(e.target, '/api/join', { code: $('code').value, name }, () => student(name.trim()));
};
$('teacher-form').onsubmit = (e) => {
  e.preventDefault();
  void submit(e.target, '/api/teacher', { passcode: $('passcode').value }, (answer) => {
    $('passcode').value = '';
    teacher(answer.code);
  });
};

// A link from the teacher, /?code=K7MQ2D, fills in the code.
const fromLink = new URLSearchParams(location.search).get('code');
if (fromLink) $('code').value = fromLink.toUpperCase();

// After a reload, go back into the class the session belongs to.
const res = await fetch('/api/me');
const me = await res.json().catch(() => ({}));
if (res.ok && me.role === 'teacher') teacher(me.code);
else if (res.ok && me.role === 'student') student(me.name);
else home(me.ended ? 'The class has ended.' : '');
