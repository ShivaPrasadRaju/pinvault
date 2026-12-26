(() => {
  if (globalThis.pinVaultActive) return;
  globalThis.pinVaultActive = true;
  const { boardUrl, request } = PinVault;
  const { Collector, dataPin } = PinCollector;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let current, picker;

  async function pageText(url, signal, headers = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin', redirect: 'error', headers,
      signal: AbortSignal.any([signal, AbortSignal.timeout(14000)])
    });
    if (!response.ok) throw new Error('Pinterest did not return this page.');
    return response.text();
  }

  // Use only the continuation cursor and feed options supplied for this board.
  // If a page refuses a request, leave subsequent loading to Pinterest's grid.
  async function continueFeeds(scan) {
    const { board, controller } = scan;
    const seen = new Set();
    for (const page of board.pages.splice(0)) {
      let { bookmark, options, target, resource, section } = page;
      while (!controller.signal.aborted && !board.complete && bookmark && bookmark !== '-end-' && !seen.has(bookmark)) {
        seen.add(bookmark);
        const source = new URL(target).pathname;
        const query = new URLSearchParams({
          source_url: source,
          data: JSON.stringify({ options: { ...options, bookmarks: [bookmark] }, context: {} }),
          _: String(Date.now())
        });
        await wait(450);
        if (board.complete || current !== scan) return;
        try {
          const text = await pageText('/resource/' + resource + '/get/?' + query, controller.signal,
            { 'X-Requested-With': 'XMLHttpRequest', 'X-Pinterest-Source-Url': source, Accept: 'application/json' });
          const data = JSON.parse(text);
          const result = data?.resource_response;
          if (!Array.isArray(result?.data) || !result.data.length) break;
          for (const item of result.data) {
            if (item?.board?.id && String(item.board.id) !== board.boardId) continue;
            board.add(dataPin(item), section || item?.board_section?.title);
          }
          bookmark = result.bookmark || data.resource?.options?.bookmarks?.[0];
          scan.notify();
        } catch { break; }
      }
    }
  }

  async function readPage(scan, section) {
    const { board, controller } = scan;
    const url = section?.url || board.url;
    try {
      const html = await pageText(url, controller.signal);
      if (current !== scan || controller.signal.aborted) return;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      board.hydration(doc, url);
      if (section && doc.querySelector('[data-test-id="board-section-title"],[data-test-id="board-header"],[data-test-id="board-title"]')) {
        board.dom(doc, section);
      }
      scan.notify();
    } catch { /* A restricted page is never counted as collected. */ }
  }

  async function loadData(scan) {
    const { board } = scan;
    if (!board.boardId && !board.complete) await readPage(scan);
    await continueFeeds(scan);
  }

  function findScroller() {
    const grid = document.querySelector('[data-test-id="feed"], [data-grid-item], [data-test-id="pin"]');
    for (let el = grid?.parentElement; el && el !== document.body; el = el.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
    }
    return document.scrollingElement || document.documentElement;
  }

  async function scanBoard(scan) {
    const { board, controller, scanId } = scan;
    const check = () => current === scan && boardUrl(location.href) === board.url && !controller.signal.aborted;
    let observer, scroller, original, lastReport = '', pending, lastGrid = 0;
    scan.notify = () => {
      const summary = board.summary();
      const key = JSON.stringify(summary);
      if (lastReport === key || !check()) return;
      lastReport = key;
      pending = request('progress', { scanId, summary }).catch(() => {});
    };
    const collect = () => {
      if (!check()) return;
      board.dom();
      scan.notify();
    };
    const readGrid = async () => {
      if (Date.now() - lastGrid < 540 || !check()) return;
      lastGrid = Date.now();
      try {
        // Gated cards can be buttons with no pin link. Only the rendered pin fields are requested.
        const items = await request('grid', { scanId });
        if (check()) for (const raw of items) board.add(dataPin(raw), raw.section);
      } catch { /* Standard links and hydration still work without optional React data. */ }
    };
    let problem;
    try {
      board.hydration(document);
      collect();
      observer = new MutationObserver(() => {
        if (!check()) { controller.abort(); return; }
        if (!scan.queued) {
          scan.queued = true;
          queueMicrotask(() => { scan.queued = false; collect(); });
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true,
        attributeFilter: ['src', 'srcset', 'href', 'poster', 'data-pin-id'] });
      const dataPromise = loadData(scan);
      for (let attempt = 0; check() && !board.hasBoard && attempt < 15; attempt++) {
        await wait(220);
        collect();
      }
      scroller = findScroller();
      original = { top: scroller.scrollTop, left: scroller.scrollLeft, behavior: 'instant' };
      if (check() && board.hasBoard) {
        await readGrid();
        if (!board.complete) scroller.scrollTo({ top: 0, behavior: 'instant' });
        let unchangedSince = Date.now(), lastMark = '', boundarySince = 0;
        while (check() && !board.complete) {
          await wait(260);
          if (!check()) break;
          await readGrid();
          collect();
          if (board.complete || !check()) break;
          const y = scroller.scrollTop, height = scroller.clientHeight || innerHeight;
          const bottom = Math.max(0, scroller.scrollHeight - height);
          const mark = [board.pins.size, board.sections.size, Math.round(y), Math.round(bottom)].join('/');
          if (mark !== lastMark) { lastMark = mark; unchangedSince = Date.now(); }
          const idle = Date.now() - unchangedSince;
          const boundary = document.querySelector('[data-test-id="more-ideas"],[data-test-id="more-ideas-feed"],[data-test-id="related-pins"]');
          const beyondPins = boundary && boundary.getBoundingClientRect().top < innerHeight;
          if (beyondPins && !boundarySince) boundarySince = Date.now();
          if (beyondPins && Date.now() - boundarySince > 900) break;
          const loading = document.querySelector('[data-test-id="feed"] [role="progressbar"],[data-test-id="spinner"]');
          if (idle > (loading ? 12500 : 5100)) break;
          if (y >= bottom - 2 && idle > 1500 && !scan.nudged) {
            scan.nudged = true;
            scroller.scrollTo({ top: Math.max(0, bottom - height * .5), behavior: 'instant' });
          } else if (!beyondPins) {
            scroller.scrollTo({ top: Math.min(bottom, y + Math.max(200, height * .78)), behavior: 'instant' });
          }
        }
      }
      await dataPromise;
      for (const section of board.sections.values()) {
        if (!check() || board.complete) break;
        await readPage(scan, section);
        await continueFeeds(scan);
      }
      if (check()) collect();
      if (!board.hasBoard) problem = 'Couldn’t verify a Pinterest board here. Open a board you can view and extract again.';
      else if (!board.pins.size) problem = board.total === 0 ? 'This board is empty.' :
        'No downloadable pins were visible. Check that Pinterest has loaded the board and try again.';
    } catch (error) {
      console.warn('PinVault scan interrupted:', error.message);
      problem = 'Pinterest changed while scanning. Extract again to check the board.';
    } finally {
      observer?.disconnect();
      if (check() && original && scroller.isConnected) scroller.scrollTo(original);
    }
    if (!check()) return;
    await pending;
    scan.finished = true;
    try {
      const summary = { ...board.summary(), phase: problem ? 'error' : 'ready', note: problem,
        verified: !problem && board.complete, at: Date.now() };
      // Chunk messages so even large boards stay below the extension messaging size limit.
      let pins = [];
      for (const pin of board.pins.values()) {
        pins.push(pin);
        if (pins.length === 250) {
          await request('chunk', { scanId, pins });
          pins = [];
        }
      }
      if (pins.length) await request('chunk', { scanId, pins });
      await request('finish', { scanId, summary, sections: [...board.sections.values()] });
    } catch {
      await request('scanError', { scanId }).catch(() => {});
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || msg.target !== 'board') return;
    if (msg.type === 'probe') {
      respond({ scanId: current?.scanId, url: boardUrl(location.href), finished: current?.finished });
    } else if (msg.type === 'selection') {
      respond({ ids: picker?.selection() });
    } else if (msg.type === 'scan' && msg.url === boardUrl(location.href)) {
      picker?.close();
      current?.controller.abort();
      current = { scanId: msg.scanId, controller: new AbortController(), board: new Collector(msg.url) };
      respond({ ok: true });
      void scanBoard(current);
    } else if (msg.type === 'pick' && current?.finished && current.scanId === msg.scanId && current.board.url === boardUrl(location.href)) {
      picker?.close();
      picker = openPinPicker(current.board, current.scanId);
      respond({ ok: true });
    } else respond({ ok: false });
  });
  addEventListener('pagehide', () => { picker?.close(); current?.controller.abort(); current = null; });
  const onNavigate = () => {
    if (current && current.board.url !== boardUrl(location.href)) {
      current.controller.abort();
      current = null;
      picker?.close();
    }
  };
  addEventListener('popstate', onNavigate);
  globalThis.navigation?.addEventListener('navigatesuccess', onNavigate);
})();
