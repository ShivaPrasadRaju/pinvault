(() => {
  if (globalThis.openPinPicker) return;
  globalThis.openPinPicker = (board, scanId) => {
    const selected = new Set();
    const host = document.createElement('div');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing:border-box; font:600 14px/1.3 system-ui,sans-serif; color:#100b40 }
      aside { position:absolute; bottom:22px; left:50%; transform:translateX(-50%);
        display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:center;
        background:white; border:2px solid #100b40; border-radius:14px; box-shadow:4px 4px #080067;
        padding:12px 16px; width:max-content; max-width:94vw; pointer-events:auto }
      button { border:0; background:white; cursor:pointer; padding:7px; border-radius:7px; color:#6037db }
      button:hover { background:#f0ebff }
      button:disabled { opacity:.55; cursor:default }
      button:focus-visible { outline:3px solid #ad99fc }
      .download { border:2px solid #100b40; background:#7854fa; color:white; padding:9px 14px; box-shadow:2px 2px #080067 }
      .download:hover { background:#6744e3 }
      .card { position:absolute; padding:0; border-radius:16px; pointer-events:auto; background:transparent }
      .card:hover,.card[aria-checked=true] { background:#7854fa1a; box-shadow:inset 0 0 0 4px #7854fa }
      .card::before { content:""; position:absolute; top:var(--check-top,10px); left:10px; width:24px; height:24px;
        border:3px solid #7854fa; border-radius:8px; background:white; box-shadow:0 1px 6px #100b4055 }
      .card[aria-checked=true]::before { content:"✓"; background:#7854fa; color:white; font:bold 18px/24px system-ui }
    `;
    const layer = document.createElement('div');
    const toolbar = document.createElement('aside');
    const count = document.createElement('span');
    count.setAttribute('aria-live', 'polite');
    const makeButton = (label, fn) => {
      const el = document.createElement('button');
      el.textContent = label;
      el.onclick = fn;
      return el;
    };
    const all = makeButton('Select all', () => {
      for (const id of board.pins.keys()) selected.add(id);
      update();
    });
    const none = makeButton('Deselect all', () => { selected.clear(); update(); });
    const cancel = makeButton('Cancel', close);
    const download = makeButton('Download selected', async () => {
      download.disabled = true;
      try {
        await PinVault.request('selected', { scanId, ids: [...selected] });
        close();
      } catch (error) { count.textContent = error.message; download.disabled = false; }
    });
    download.className = 'download';
    toolbar.append(all, none, count, download, cancel);
    root.append(style, layer, toolbar);
    document.documentElement.append(host);
    const checks = new Map();
    let frame;
    function update() {
      count.textContent = selected.size + ' of ' + board.pins.size + ' selected';
      download.disabled = selected.size === 0;
      for (const box of checks.values()) box.setAttribute('aria-checked', String(selected.has(box.dataset.id)));
    }
    function draw() {
      frame = null;
      const visible = new Set();
      for (const card of PinCollector.cards()) {
        const pin = PinCollector.domPin(card, board.aliases);
        if (!board.pins.has(pin?.id)) continue;
        const rect = (card.querySelector('img,video') || card).getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= innerHeight || rect.width < 15 || rect.height < 15) continue;
        visible.add(card);
        let box = checks.get(card);
        if (!box) {
          box = makeButton('', () => {
            const id = box.dataset.id;
            if (selected.has(id)) selected.delete(id);
            else selected.add(id);
            update();
          });
          box.className = 'card';
          box.setAttribute('role', 'checkbox');
          checks.set(card, box);
          layer.append(box);
        }
        box.dataset.id = pin.id;
        box.setAttribute('aria-label', 'Select pin ' + pin.id);
        box.style.setProperty('--check-top', Math.max(10, Math.min(rect.height - 33, 10 - rect.top)) + 'px');
        Object.assign(box.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
      }
      for (const [card, box] of checks) if (!visible.has(card)) { box.remove(); checks.delete(card); }
      update();
    }
    const schedule = () => { if (frame == null) frame = requestAnimationFrame(draw); };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { subtree: true, attributes: true, childList: true, attributeFilter: ['src','href','style'] });
    const key = event => { if (event.key === 'Escape') close(); };
    addEventListener('scroll', schedule, true);
    addEventListener('resize', schedule);
    addEventListener('keydown', key, true);
    function close() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      removeEventListener('scroll', schedule, true);
      removeEventListener('resize', schedule);
      removeEventListener('keydown', key, true);
      host.remove();
    }
    draw();
    return { close, selection: () => host.isConnected ? [...selected] : null };
  };
})();
