importScripts('common.js', 'db.js');

const { boardUrl, filename } = PinVault;
const session = chrome.storage.session;
const offscreenURL = chrome.runtime.getURL('offscreen.html');
const popupURL = chrome.runtime.getURL('popup.html');
const boardKey = id => 'board:' + id;
const jobKey = id => 'job:' + id;
const chunkKey = (scanId, index) => 'pins:' + scanId + ':' + index;
const get = async key => (await session.get(key))[key];
const put = (key, value) => session.set({ [key]: value });
const tellTab = (tabId, type, data = {}) => chrome.tabs.sendMessage(tabId, { target: 'board', type, ...data }, { frameId: 0 });
const tabLocks = new Map();

function serialize(id, operation) {
  const promise = (tabLocks.get(id) || Promise.resolve()).then(operation, operation);
  tabLocks.set(id, promise);
  const release = () => { if (tabLocks.get(id) === promise) tabLocks.delete(id); };
  promise.then(release, release);
  return promise;
}
async function clearBoard(tabId, board) {
  await session.remove(boardKey(tabId));
  if (board) await VaultDB.remove(...Array.from({ length: board.chunks }, (_, i) => chunkKey(board.scanId, i)));
}
async function clearJob(tabId, job) {
  await session.remove(jobKey(tabId));
  if (job) await VaultDB.remove('job:' + job.id, 'failed:' + job.id, 'copy:' + job.id);
}
chrome.runtime.onStartup.addListener(async () => {
  // Session keys are discarded on browser exit. Remove orphaned local records on restart.
  const keys = await VaultDB.keys();
  const active = Object.values(await session.get(null)).flatMap(s => [s.scanId, s.id]).filter(Boolean);
  await VaultDB.remove(...keys.filter(key => !active.includes(key.split(':')[1])));
});
chrome.tabs.onRemoved.addListener(tabId => {
  void serialize(tabId, async () => {
    await clearBoard(tabId, await get(boardKey(tabId)));
    const job = await get(jobKey(tabId));
    if (job?.phase !== 'running') await clearJob(tabId, job);
  });
});

let creating;
async function ensureOffscreen() {
  if (!creating) {
    creating = (async () => {
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [offscreenURL] });
      if (!contexts.length) await chrome.offscreen.createDocument({
        url: 'offscreen.html', reasons: ['BLOBS', 'CLIPBOARD'],
        justification: 'Build archives, PDFs and clipboard images locally, including while the popup is closed.'
      });
    })().finally(() => { creating = null; });
  }
  await creating;
}

// This short main-world read handles Pinterest cards without links and video players using blob URLs.
// Return only pin identifiers and media fields, never the page's React tree or application store.
function visibleMedia() {
  const results = [];
  const sizes = obj => Object.values(obj || {}).filter(x => typeof x?.url === 'string' && /^https:\/\/[\w.-]+\.pinimg\.com\//i.test(x.url))
    .map(x => ({ url: x.url, width: Number(x.width), height: Number(x.height) }));
  const boundary = document.querySelector('[data-test-id="more-ideas-feed"],[data-test-id="related-pins"],[data-test-id="board-more-ideas"]');
  for (const el of document.querySelectorAll('[data-grid-item]')) {
    if (boundary && (boundary.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    if (el.closest('[data-test-id*="related"],[data-test-id*="more-ideas"],[data-test-id*="recommend"],[data-test-id*="promoted"],[role="dialog"]')) continue;
    const inner = el.querySelector('video, [data-test-id="pin"], [data-test-id="gated-pin-rep"], img') || el;
    let node = inner[Object.keys(inner).find(k => k.startsWith('__reactFiber$'))];
    for (let i = 0; node && i < 40; i++, node = node.return) {
      const props = node.memoizedProps;
      if (props?.items && !props?.item) break;
      const pin = props?.pin || props?.item;
      if (pin?.type !== 'pin' || !pin.id || pin.is_promoted || pin.ad_match_reason) continue;
      const images = sizes(pin.images);
      const videos = sizes(pin.videos?.video_list);
      if (!images.length && !videos.length) continue;
      results.push({ type: 'pin', id: String(pin.id), images, videos: { video_list: videos },
        section: typeof pin.board_section?.title === 'string' ? pin.board_section.title : '' });
      if (videos.length || !el.querySelector('video')) break;
    }
  }
  return results;
}
async function openBoard({ tabId, url, force }) {
  if (!url || boardUrl((await chrome.tabs.get(tabId)).url) !== url) throw new Error('Open a Pinterest board and try again.');
  const board = await get(boardKey(tabId));
  const job = await get(jobKey(tabId));
  if (job?.phase === 'running') {
    const alive = await chrome.runtime.sendMessage({ target: 'exporter', type: 'probe', id: job.id }).catch(() => null);
    if (alive?.active) {
      if (board?.url === url && !force) return;
      throw new Error('An export is still running for this tab. Try again when it finishes.');
    }
    await put(jobKey(tabId), { ...job, phase: 'error', message: 'The export was interrupted. Start it again.' });
  }
  let probe = await tellTab(tabId, 'probe').catch(() => null);
  if (!probe) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['common.js', 'collector.js', 'picker.js', 'content.js'] });
    probe = await tellTab(tabId, 'probe');
  }
  if (probe.url !== url) throw new Error('The tab changed. Open PinVault again.');
  if (!force && board?.url === url && board.scanId === probe.scanId && board.phase !== 'error') return;
  await clearBoard(tabId, board);
  await clearJob(tabId, job);
  const scanId = crypto.randomUUID();
  await put(boardKey(tabId), { url, scanId, phase: 'scanning', total: null, found: 0, chunks: 0 });
  const reply = await tellTab(tabId, 'scan', { url, scanId });
  if (!reply?.ok) throw new Error('The board changed. Open PinVault again.');
}

async function scanEvent(msg, sender) {
  const tabId = sender.tab.id;
  const key = boardKey(tabId);
  const board = await get(key);
  if (!board || board.scanId !== msg.scanId || board.phase !== 'scanning') throw new Error('This scan ended.');
  if (msg.type === 'grid') {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId }, world: 'MAIN', func: visibleMedia
    });
    return frame?.result || [];
  }
  if (msg.type === 'chunk') {
    await VaultDB.put(chunkKey(board.scanId, board.chunks), msg.pins);
    board.chunks++;
  } else if (msg.type === 'scanError') {
    board.phase = 'error';
    board.note = 'Couldn’t store these pins locally. Check disk space and extract again.';
  } else {
    const { name, total, found, at, phase, note, verified } = msg.summary;
    Object.assign(board, { name, total, found });
    if (msg.type === 'finish') Object.assign(board, { phase, at, note, verified, sections: msg.sections });
  }
  await put(key, board);
}

async function startExport(msg, sender) {
  const fromPage = msg.type === 'selected';
  const tabId = fromPage ? sender.tab.id : msg.tabId;
  const board = await get(boardKey(tabId));
  const previous = await get(jobKey(tabId));
  if (previous?.phase === 'running') throw new Error('An export is already running.');
  if (!board || board.phase !== 'ready' || board.url !== boardUrl((await chrome.tabs.get(tabId)).url) ||
    (fromPage ? board.scanId !== msg.scanId : board.url !== msg.url)) throw new Error('The board changed. Extract again.');
  const retry = msg.kind === 'retry';
  const kind = fromPage ? 'zip' : retry ? previous?.kind : msg.kind;
  if (!['zip', 'pdf', 'copy'].includes(kind)) throw new Error('Choose an export format.');
  const id = crypto.randomUUID();
  const failureNumbers = retry ? new Map(await VaultDB.get('failed:' + previous.id)) : null;
  const ids = retry ? [...failureNumbers.keys()] :
    fromPage ? msg.ids : (await tellTab(tabId, 'selection')).ids;
  if (retry && !ids?.length) throw new Error('There are no failed pins to retry.');
  const filter = Array.isArray(ids) ? new Set(ids) : null;
  const pins = [];
  for (let index = 0; index < board.chunks; index++) {
    const chunk = await VaultDB.get(chunkKey(board.scanId, index));
    if (!chunk) throw new Error('The local cache is missing. Extract again.');
    for (const pin of chunk) {
      if (filter && !filter.has(pin.id)) continue;
      if (retry) pin.serial = failureNumbers.get(pin.id);
      pins.push(pin);
    }
  }
  if (!pins.length) throw new Error('Select at least one pin.');
  await ensureOffscreen();
  await VaultDB.put('job:' + id, pins);
  await clearJob(tabId, previous);
  const job = {
    id, scanId: board.scanId, phase: 'running', kind, done: 0, total: pins.length,
    message: 'Preparing ' + pins.length + (pins.length === 1 ? ' pin…' : ' pins…'),
    filename: filename(board.name) + (retry ? ' - retry' : '') + '.' + kind
  };
  await put(jobKey(tabId), job);
  try {
    const reply = await chrome.runtime.sendMessage({ target: 'exporter', type: 'start', tabId, id, kind });
    if (!reply?.ok) throw new Error('Couldn’t start the export.');
  } catch (error) {
    await put(jobKey(tabId), { ...job, phase: 'error', message: error.message });
    throw error;
  }
}

async function exportEvent(msg) {
  const key = jobKey(msg.tabId);
  const job = await get(key);
  if (!job || job.id !== msg.id || job.phase !== 'running') throw new Error('This export ended.');
  switch (msg.type) {
    case 'update':
      return put(key, { ...job, done: msg.done, message: msg.message });
    case 'save': {
      if (!msg.blob.startsWith('blob:' + chrome.runtime.getURL(''))) throw new Error('Invalid local file.');
      job.downloadId = await chrome.downloads.download({
        url: msg.blob, filename: job.filename, saveAs: false, conflictAction: 'uniquify'
      });
      return put(key, job);
    }
    case 'downloadState': {
      const [download] = await chrome.downloads.search({ id: job.downloadId });
      if (!download || download.state === 'interrupted') throw new Error('The browser interrupted the download. Try exporting again.');
      return download.state;
    }
    case 'clipboard': {
      if (!navigator.clipboard?.write || !globalThis.ClipboardItem) return false;
      const png = await VaultDB.get('copy:' + job.id);
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); return true; }
      catch { return false; }
    }
    case 'done': {
      await VaultDB.remove('job:' + job.id, 'copy:' + job.id);
      if (!await get(boardKey(msg.tabId))) return clearJob(msg.tabId, job);
      await put(key, { ...job, phase: msg.error ? 'error' : 'done', failed: msg.failed, message: msg.message });
      break;
    }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || msg.target !== 'worker') return;
  let action;
  if (sender.url === popupURL) {
    if (msg.type === 'open') action = () => openBoard(msg);
    if (msg.type === 'export') action = () => startExport(msg, sender);
    if (msg.type === 'pick') action = async () => {
      const board = await get(boardKey(msg.tabId));
      const reply = await tellTab(msg.tabId, 'pick', { scanId: board?.scanId });
      if (!reply?.ok) throw new Error('Extract again to refresh the picker.');
    };
  } else if (sender.url === offscreenURL) {
    action = () => exportEvent(msg);
  } else if (sender.tab && sender.frameId === 0 && boardUrl(sender.url)) {
    if (['progress', 'grid', 'chunk', 'finish', 'scanError'].includes(msg.type)) action = () => scanEvent(msg, sender);
    if (msg.type === 'selected') action = () => startExport(msg, sender);
  }
  if (!action) return;
  serialize(sender.url === popupURL || sender.url === offscreenURL ? msg.tabId : sender.tab.id, action)
    .then(value => respond({ ok: true, value }), error => respond({ ok: false, error: error.message }));
  return true;
});
