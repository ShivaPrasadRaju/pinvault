(() => {
  if (globalThis.PinVault) return;
  const reserved = /^(?:pin|pins|ideas|search|explore|today|shopping|business|settings|login|signup|help|topics|developer|developers|about|videos|watch|categories|board|boards|messages|notifications|home|discover|resource|oauth|advertiser|ads|merchant|privacy|policy|collage|story|source|invite|invitation|pw|sent|shopping-spotlight|reports|creators|businesshub|conversion-insights|analytics|boardsfeed|_.*)$/i;
  const pinterest = /^(?:[a-z0-9-]+\.)*pinterest\.(?:com|ca|de|fr|es|it|ch|at|pt|se|dk|fi|cl|ph|nz|ie|ru|jp|kr|nl|be|co\.uk|co\.kr|co\.nz|co\.in|com\.au|com\.mx|com\.br|com\.tr|in)$/i;
  function boardUrl(input) {
    try {
      const url = new URL(input);
      const parts = url.pathname.split('/').filter(Boolean);
      if (url.protocol !== 'https:' || !pinterest.test(url.hostname) ||
          url.port || url.username || url.password || parts.length < 2 || parts.length > 3 ||
          reserved.test(parts[0]) || parts.slice(1).some(p => p.startsWith('_')) ||
          /^(?:following|followers|more_ideas|organize)$/.test(parts.at(-1))) return '';
      return url.origin + '/' + parts.join('/') + '/';
    } catch { return ''; }
  }

  function mediaUrl(input) {
    if (typeof input !== 'string' || !input.startsWith('https://')) return '';
    try {
      const url = new URL(input);
      if (url.username || url.password || url.port || !/^(?:[\w-]+\.)+pinimg\.com$/i.test(url.hostname)) return '';
      url.hash = '';
      return url.href;
    } catch { return ''; }
  }

  function filename(name) {
    let safe = Array.from(name.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_'))
      .slice(0, 100).join('').trim().replace(/^[. ]+|[. ]+$/g, '');
    if (/^(?:con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) safe = '_' + safe;
    return safe || 'Pinterest board';
  }

  async function request(type, payload = {}) {
    const reply = await chrome.runtime.sendMessage({ target: 'worker', type, ...payload });
    if (!reply?.ok) throw new Error(reply?.error || 'PinVault couldn’t reach this tab. Open the popup again.');
    return reply.value;
  }

  globalThis.PinVault = Object.freeze({ boardUrl, mediaUrl, filename, request });
})();
