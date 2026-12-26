(() => {
  if (globalThis.PinCollector) return;
  const { boardUrl, mediaUrl } = PinVault;
  const cardSelector = '[data-grid-item], [data-test-id="pin"], [data-test-id="gated-pin-rep"], [data-pin-id], a[href*="/pin/"]';
  const excluded = '[data-test-id*="related"], [data-test-id*="recommend"], [data-test-id*="more-ideas"], [data-test-id*="promoted"], [data-test-id="board-card"], [data-test-id*="section-card"], [data-test-id="board-header"], [role="dialog"], header, nav';
  const path = input => {
    try { return decodeURIComponent(new URL(input, location.origin).pathname).replace(/\/+$/, '').toLowerCase(); }
    catch { return ''; }
  };
  const json = text => { try { return JSON.parse(text); } catch { return null; } };
  const asId = val => (typeof val === 'string' || Number.isSafeInteger(val)) && /^[\w-]+$/.test(val) ? String(val) : '';
  const exactCount = val => {
    if (Number.isSafeInteger(val) && val >= 0) return val;
    if (typeof val !== 'string') return null;
    const match = val.trim().match(/^(?:[^\d]*)?(\d{1,3}(?:[.,\s\u00a0]\d{3})+|\d+)(?=$|\s|pins?\b)/i);
    return match ? Number(match[1].replace(/\D/g, '')) : null;
  };
  function mediaKey(input) {
    return mediaUrl(input)?.split(/[?#]/)[0].split('/').at(-1).split('.')[0] || '';
  }
  function sorted(entries, video = false) {
    const urls = new Map();
    for (const entry of entries) {
      const url = mediaUrl(entry?.url || entry);
      if (!url || (video && !/\.mp4(?:$|\?)/i.test(url))) continue;
      const match = url.match(/\/(\d+)x(?:\d*|[a-z]+)\//);
      let score = Number(entry.width) || Number(match?.[1]) || 1;
      if (video) score *= Number(entry.height) || 1;
      else if (/\/originals\//.test(url)) score += 1e7;
      else if (match && !url.includes('/videos/')) {
        const original = url.replace(match[0], '/originals/');
        if (!urls.has(original)) urls.set(original, 1e6 + score);
      }
      urls.set(url, Math.max(urls.get(url) || 0, score));
    }
    return Array.from(urls).sort((a,b) => b[1] - a[1]).map(([url]) => url);
  }
  function dataPin(raw) {
    const id = asId(raw?.id || raw?.pin_id);
    if (!id || (raw.type && raw.type !== 'pin') || raw.is_promoted || raw.ad_match_reason) return;
    const block = raw.story_pin_data?.pages?.[0]?.blocks?.find(b => b.video || b.image);
    const videos = sorted([
      ...Object.values(raw.videos?.video_list || {}),
      ...Object.values(block?.video?.video_list || {}),
      raw.video_url, raw.video?.url
    ], true);
    const images = sorted([
      ...Object.values(raw.images || {}), raw.image_original_url, raw.image, block?.image,
      raw.images?.orig?.url, ...Object.values(raw.videos?.video_list || {}).map(v => v?.thumbnail)
    ]);
    if (videos.length || images.length) return { id, images, videos };
  }

  function cards(root = document) {
    const unique = new Set();
    const boundary = root.querySelector('[data-test-id="more-ideas-feed"],[data-test-id="related-pins"],[data-test-id="board-more-ideas"]');
    for (const element of root.querySelectorAll(cardSelector)) {
      if (boundary && (boundary.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      const card = element.closest('[data-grid-item]') ||
        element.closest('[data-test-id="pin"], [data-test-id="gated-pin-rep"], [data-pin-id]') || element;
      if (!card.closest(excluded) && !card.querySelector('[data-test-id*="promoted"],[data-test-id="board-card"],[data-test-id*="section-card"]')) unique.add(card);
    }
    return unique;
  }
  function domPin(card, aliases) {
    const link = card.matches('a') ? card : card.querySelector('a[href*="/pin/"]');
    const segment = link?.getAttribute('href')?.match(/\/pin\/([^/?#]+)/)?.[1] || '';
    const id = asId(segment.startsWith('e1_') ? segment : segment.split('--').at(-1)) || asId(card.dataset.pinId || card.querySelector('[data-pin-id]')?.dataset.pinId);
    const img = card.querySelector('img[src*="pinimg.com"]:not([src*="user_avatar"]):not([src*="/avatars/"]),img[srcset*="pinimg.com"]');
    const video = card.querySelector('video');
    const sources = (img?.srcset || '').split(',').map(part => part.trim().split(/\s/)[0]);
    const images = sorted([...sources, img?.currentSrc, img?.src, img?.dataset.src, video?.poster]);
    const videos = sorted([video?.currentSrc, video?.src, ...Array.from(card.querySelectorAll('video source'), v => v.src)], true);
    const known = images.map(url => aliases.get(mediaKey(url))).find(Boolean);
    const pinId = id || known;
    if (pinId) return { id: pinId, images, videos };
  }

  class Collector {
    constructor(url) {
      this.url = url;
      this.key = path(url);
      this.section = this.key.split('/').length === 4;
      this.pins = new Map();
      this.aliases = new Map();
      this.sections = new Map();
      this.pages = [];
      this.boardId = '';
      this.total = null;
      this.name = '';
      this.hasBoard = false;
    }
    get complete() { return this.total > 0 && this.pins.size === this.total; }
    add(pin, section = '') {
      if (!pin || (!pin.images.length && !pin.videos.length)) return;
      const existing = this.pins.get(pin.id);
      if (existing) {
        // Keep the original source ranking from page data when the grid later shows a thumbnail.
        for (const field of ['images','videos']) {
          if (!pin[field].some(url => !existing[field].includes(url))) continue;
          const merged = Array.from(new Set([...existing[field], ...pin[field]]));
          existing[field] = field === 'images' ? merged.sort((a,b) => Number(b.includes('/originals/')) - Number(a.includes('/originals/'))) : merged;
        }
        if (section) existing.section = section;
      } else {
        if (section) pin.section = section;
        this.pins.set(pin.id, pin);
      }
      for (const image of pin.images) this.aliases.set(mediaKey(image), pin.id);
    }
    addSection(obj) {
      if (!obj || this.section) return;
      const raw = obj.url || (obj.slug && this.url + obj.slug + '/');
      if (!raw) return;
      let url;
      try { url = boardUrl(new URL(raw, this.url)); } catch { return; }
      if (!url || new URL(url).origin !== location.origin || !path(url).startsWith(this.key + '/')) return;
      const prev = this.sections.get(path(url));
      this.sections.set(path(url), {
        url, name: obj.title || obj.name || prev?.name || path(url).split('/').pop(),
        id: asId(obj.id) || prev?.id, count: exactCount(obj.pin_count) ?? prev?.count
      });
    }
    header(doc) {
      const title = doc.querySelector('[data-test-id="board-section-title"], [data-test-id="board-title"], [data-test-id="board-header"] h1, h1');
      const label = doc.querySelector('[data-test-id="pin-count"], [data-test-id="board-count-info"], [data-test-id="board-pin-count"]');
      if (title && (!this.name || this.section)) this.name = title.textContent.trim() || this.name;
      if (!this.hasBoard && (label || doc.querySelector('[data-test-id="board-header"],[data-test-id="board-title"]') ||
          (title && doc.querySelector('[data-test-id="feed"] a[href*="/pin/"]') && !doc.querySelector('[data-test-id="profile-header"]')))) this.hasBoard = true;
      const count = exactCount(label?.textContent);
      if (count != null && (!this.section || label?.closest('[data-test-id*="section"]') || this.total == null)) this.total = count;
    }
    dom(doc = document, section) {
      if (!section) {
        this.header(doc);
        for (const link of doc.querySelectorAll('a[href]')) {
          if (link.pathname && path(link.href).startsWith(this.key + '/')) {
            this.addSection({ url: link.href, title: link.querySelector('[data-test-id*="title"]')?.textContent?.trim() });
          }
        }
      }
      for (const card of cards(doc)) this.add(domPin(card, this.aliases), section?.name);
    }

    hydration(doc, target = this.url) {
      const isSection = path(target).split('/').length === 4;
      const parent = path(target).split('/').slice(0,3).join('/');
      for (const script of doc.querySelectorAll('script#__PWS_INITIAL_PROPS__,script#__PWS_DATA__,script#__NEXT_DATA__')) {
        const parsed = json(script.textContent);
        const state = parsed?.initialReduxState || parsed?.props?.pageProps?.initialReduxState;
        if (!state) continue;
        const boards = Object.values(state.boards || {});
        for (const value of Object.values(state.resources?.BoardResource || {})) boards.push(value?.data);
        const board = boards.find(b => b?.url && path(b.url) === parent);
        if (!board) continue; // The initial payload can refer to an earlier route in the same tab.
        const id = asId(board.id);
        if (!id || (this.boardId && id !== this.boardId)) continue;
        this.boardId = id;
        const sections = Object.values(state.boardsections || state.boardSections || {}).concat(board.sections || []);
        for (const resource of Object.values(state.resources?.BoardSectionsResource || {})) {
          if (Array.isArray(resource?.data)) sections.push(...resource.data);
        }
        for (const sec of sections) {
          if (sec?.board_id && String(sec.board_id) !== id) continue;
          this.addSection(sec);
        }
        const section = sections.find(s => s && (path(s.url || '/') === path(target) ||
          (s.slug && path(board.url + s.slug) === path(target)))) || this.sections.get(path(target));
        const sectionId = asId(section?.id);
        if (target === this.url && (!isSection || sectionId)) {
          this.hasBoard = true;
          this.name = isSection ? section?.title || section?.name || this.name : board.name;
          this.total = exactCount(isSection ? section?.pin_count : board.pin_count) ?? this.total;
        }
        const include = item => {
          const raw = state.pins?.[item?.id] || item;
          if (raw?.board?.id && String(raw.board.id) !== id) return;
          const sectionName = section?.name || section?.title || raw?.board_section?.title;
          this.add(dataPin(raw), sectionName);
        };
        for (const [key, feed] of Object.entries(state.feeds || {})) {
          const [type, ...parts] = key.toLowerCase().split(':');
          if (!(isSection ? sectionId && type.includes('section') && parts.includes(sectionId)
            : type === 'boardfeed' && parts.includes(id))) continue;
          if (Array.isArray(feed)) feed.forEach(include);
        }
        for (const resource of ['BoardFeedResource', 'BoardSectionPinsResource']) {
          for (const [key, feed] of Object.entries(state.resources?.[resource] || {})) {
            const entries = json(key);
            if (!Array.isArray(entries) || !entries.every(e => Array.isArray(e))) continue;
            const options = Object.fromEntries(entries);
            const sid = asId(options.section_id || options.board_section_id);
            if (isSection ? !sid || (sid !== sectionId && !path(target).endsWith('/' + sid))
              : String(options.board_id) !== id || sid) continue;
            if (Array.isArray(feed?.data)) feed.data.forEach(include);
            if (feed?.nextBookmark && feed.nextBookmark !== '-end-') {
              this.pages.push({ resource, options, bookmark: feed.nextBookmark, target, section: section?.title || section?.name });
            }
          }
        }
        // Some builds omit the feed index. Only use explicitly associated records in that case.
        for (const raw of Object.values(state.pins || {})) {
          if (String(raw?.board?.id || raw?.board_id) !== id) continue;
          if (!isSection || (sectionId && String(raw?.board_section?.id || raw?.section_id) === sectionId)) include(raw);
        }
      }
    }
    summary() {
      const fallback = this.key.split('/').at(-1).replace(/-/g, ' ');
      return { url: this.url, name: this.name || fallback, total: this.total, found: this.pins.size };
    }
  }
  globalThis.PinCollector = { Collector, cards, domPin, dataPin };
})();
