const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
const form = $('open');

// The passcode goes in a header, never in the URL.
function query() {
  const { from, to, granularity } = Object.fromEntries(new FormData(form));
  const q = new URLSearchParams({ granularity });
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  return q;
}
async function call(path) {
  const res = await fetch(path, { headers: { authorization: `Bearer ${form.passcode.value}` } });
  if (!res.ok) throw new Error((await res.json()).error);
  return res;
}

function allowance(free) {
  $('allowance').hidden = !free;
  if (!free) return;
  const until = free.periodEnd ? new Date(free.periodEnd).toLocaleDateString() : 'the end of the period';
  let text = `$${free.usedUsd} of the $${free.allowanceUsd} free allowance used, until ${until}`;
  if (free.betaCreditUsd && Number(free.betaCreditUsd) > 0) text += ` ($${free.baseAllowanceUsd} plus a $${free.betaCreditUsd} beta credit)`;
  text += `. Plan: ${free.plan ?? 'unknown'}.`;
  if (free.allowanceExceeded) text += ' The allowance is used up: new joins are refused until the next period.';
  if (free.spendingLimitUsd) text += ` Billable so far: $${free.billableUsd} of a $${free.spendingLimitUsd} spending limit.`;
  $('allowance-text').textContent = text;
  $('allowance-bar').value = Math.min(1, Number(free.usedUsd) / Number(free.allowanceUsd || 1));
}

form.onsubmit = async (e) => {
  e.preventDefault();
  show('Loading...');
  try {
    const report = await (await call(`/api/usage?${query()}`)).json();
    show(`${report.from} to ${report.to}`);
    allowance(report.freeTier);
    $('rows').replaceChildren(...report.rows.map((r) => {
      const tr = document.createElement('tr');
      for (const v of [r.period, r.participantMinutes, r.moderationMinutes]) {
        const td = document.createElement('td'); td.textContent = v; tr.append(td);
      }
      return tr;
    }));
    $('total-p').textContent = report.totals.participantMinutes;
    $('total-m').textContent = report.totals.moderationMinutes;
    document.querySelector('table').hidden = false;
  } catch (err) {
    show(String(err.message || err));
  }
};

// The CSV needs the passcode header too, so it is fetched and saved from here.
$('csv').onclick = async () => {
  try {
    const res = await call(`/api/usage?${query()}&format=csv`);
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition'))?.[1] || 'usage.csv';
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: name });
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (err) {
    show(String(err.message || err));
  }
};
