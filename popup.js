const $ = id => document.getElementById(id);
const { boardUrl, request } = PinVault;
let tabId, url, board, job, busy = true;
$('version').textContent = 'v' + chrome.runtime.getManifest().version;

function age(timestamp) {
  if (!timestamp) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + ' min ago';
  return minutes < 1440 ? Math.floor(minutes / 60) + ' hr ago' : Math.floor(minutes / 1440) + ' d ago';
}
function pins(n) { return n.toLocaleString() + (n === 1 ? ' pin' : ' pins'); }

function render() {
  const scanning = board?.phase === 'scanning';
  const running = job?.phase === 'running';
  const ready = board?.phase === 'ready' && board.found > 0;
  const disabled = busy || !ready || running;
  for (const id of ['zip', 'pdf', 'copy', 'pick']) $(id).disabled = disabled;
  $('scan').disabled = busy || !url || scanning || running;
  $('retry').hidden = !(job?.failed > 0 && !disabled);
  const name = board?.name || (url ? 'Reading board…' : 'Open a Pinterest board');
  $('name').textContent = name;
  $('name').title = name;
  $('count').replaceChildren();
  const total = board?.total ?? (board?.phase === 'error' ? null : board?.found);
  if (total != null) {
    const b = document.createElement('b');
    b.textContent = total.toLocaleString();
    $('count').append(b, total === 1 ? ' pin' : ' pins', board.total == null ? ' found' : '');
  } else $('count').textContent = url ? 'Pinterest' : 'No board detected';
  $('age').textContent = age(board?.at);
  let label = '', tone = '', progress, message;
  if (!url) {
    message = 'Open a board on Pinterest, then click PinVault to collect its pins automatically.';
  } else if (board?.phase === 'error') {
    message = board.note;
    label = 'Check board';
    tone = 'warn';
  } else if (scanning || !board) {
    label = 'Extracting…';
    message = board?.total ? `Collecting ${board.found} of ${pins(board.total)}…` : `Collecting pins… ${board?.found || 0} found.`;
    progress = board?.total ? Math.min(99, Math.round(board.found * 100 / board.total)) : null;
  } else if (board.verified) {
    label = '✓ All pins available';
    tone = 'good';
    message = board.found === 1 ? 'This pin is available to download in its highest available quality.'
      : `All ${pins(board.found)} are available to download in their highest available quality.`;
  } else {
    tone = 'warn';
    label = board.total != null && board.found < board.total ? 'Partial board' : 'Unverified';
    message = board.note || (board.total != null && board.found < board.total
      ? `Found ${board.found} of ${pins(board.total)}. You can export these pins or extract again.`
      : `Found ${pins(board.found)}. Pinterest didn’t confirm the full board count.`);
  }
  if (job && !scanning && ready) {
    if (running) {
      label = job.kind === 'copy' ? 'Copying…' : 'Exporting…';
      tone = '';
      progress = job.total ? Math.round(job.done * 100 / job.total) : null;
    } else if (job.failed || job.phase === 'error') {
      label = job.failed ? job.failed + ' failed' : 'Export failed';
      tone = 'warn';
    }
    message = job.message;
  }
  $('message').textContent = message;
  $('status').hidden = !label;
  $('status').textContent = label;
  $('status').dataset.tone = tone;
  $('meter').hidden = progress === undefined;
  if (progress == null) $('bar').removeAttribute('value');
  else $('bar').value = progress;
  $('percent').textContent = progress == null ? '' : progress + '%';
}

async function sync() {
  const keys = ['board:' + tabId, 'job:' + tabId];
  const data = await chrome.storage.session.get(keys);
  board = data[keys[0]]?.url === url ? data[keys[0]] : null;
  job = data[keys[1]]?.scanId === board?.scanId ? data[keys[1]] : null;
}
function showError(error) {
  busy = false;
  if (board?.phase === 'ready') job = { phase: 'error', message: error.message };
  else board = { name: 'Can’t read board', phase: 'error', note: error.message };
  render();
}
async function action(type) {
  busy = true;
  render();
  try {
    if (type === 'pick') {
      await request('pick', { tabId, url });
      window.close();
      return;
    }
    if (type === 'scan' || type === 'open') await request('open', { tabId, url, force: type === 'scan' });
    else await request('export', { tabId, url, kind: type });
    await sync();
    busy = false;
    render();
  } catch (error) { showError(error); }
}

for (const id of ['scan', 'copy', 'pdf', 'zip', 'pick', 'retry']) $(id).onclick = () => action(id);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && (changes['board:' + tabId] || changes['job:' + tabId])) {
    sync().then(render).catch(showError);
  }
});
setInterval(() => { $('age').textContent = age(board?.at); }, 15000);
(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id;
  url = boardUrl(tab.url);
  if (!url) {
    busy = false;
    render();
    return;
  }
  await sync();
  render();
  await action('open');
})().catch(showError);
