// Standalone checks, excluded from the install archive. Run with node --test tests/extension.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const manifest = require('../manifest.json');
globalThis.JSZip = require('../vendor/jszip.min.js');
require('../common.js');
require('../archive.js');
require('../collector.js');

test('manifest and extension pages resolve to bundled files', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.host_permissions, ['https://*.pinimg.com/*']);
  const files = [manifest.background.service_worker, ...Object.values(manifest.icons)];
  for (const page of [manifest.action.default_popup, 'offscreen.html']) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) files.push(match[1]);
  }
  files.forEach(file => assert.ok(fs.statSync(path.join(root, file)).isFile(), file));
});

test('accept only board routes and HTTPS Pinterest media', () => {
  const url = 'https://www.pinterest.com/owner/ideas/';
  assert.equal(PinVault.boardUrl(url + '?sort=recent#pin'), url);
  assert.ok(PinVault.boardUrl('https://br.pinterest.com/owner/board/section/'));
  for (const input of ['/owner/', '/pin/1234/', '/search/pins/', '/owner/_created/', '/ideas/fashion/']) {
    assert.equal(PinVault.boardUrl('https://www.pinterest.com' + input), '');
  }
  assert.equal(PinVault.boardUrl('https://pinterest.com.example.net/user/board/'), '');
  assert.equal(PinVault.mediaUrl('https://i.pinimg.com/abc.png'), 'https://i.pinimg.com/abc.png');
  for (const input of ['https://i.pinimg.com.evil.test/1', 'http://i.pinimg.com/1', 'blob:x', 'data:,', 'file:///1']) {
    assert.equal(PinVault.mediaUrl(input), '');
  }
});

test('Windows filenames stay local and keep board names', () => {
  assert.equal(PinVault.filename('2027'), '2027');
  assert.equal(PinVault.filename('CON'), '_CON');
  assert.equal(PinVault.filename(' . . '), 'Pinterest board');
  assert.equal(PinVault.filename('One:Two/Three'), 'One_Two_Three');
});

test('prioritize full-size media and retain distinct IDs even for identical photos', () => {
  globalThis.location = new URL('https://www.pinterest.com/user/board/');
  const board = new PinCollector.Collector(location.href);
  const raw = {
    id: '90071992547409931', type: 'pin',
    images: { '236x': { url: 'https://i.pinimg.com/236x/a.jpg' }, orig: { url: 'https://i.pinimg.com/originals/a.gif' } },
    videos: { video_list: {
      sd: { width: 540, height: 960, url: 'https://v1.pinimg.com/sd.mp4' },
      hd: { width: 720, height: 1280, url: 'https://v1.pinimg.com/hd.mp4' },
      playlist: { url: 'https://v1.pinimg.com/play.m3u8' }
    } }
  };
  const pin = PinCollector.dataPin(raw);
  assert.equal(pin.images[0], raw.images.orig.url);
  assert.deepEqual(pin.videos, ['https://v1.pinimg.com/hd.mp4', 'https://v1.pinimg.com/sd.mp4']);
  board.total = 2;
  board.add(pin);
  board.add(PinCollector.dataPin(raw));
  assert.equal(board.complete, false);
  board.add(PinCollector.dataPin({ ...raw, id: '90071992547409932' }));
  assert.equal(board.pins.size, 2);
  assert.equal(board.complete, true);
  board.total = null;
  assert.equal(board.complete, false);
});

test('STORE archives retain names, bytes, order, CRCs and nothing else', async () => {
  const entries = [], payloads = new Map();
  for (const [i, ext] of ['jpg', 'png', 'webp', 'gif', 'mp4'].entries()) {
    const name = '00' + (i + 1) + '.' + ext;
    const bytes = new Uint8Array((i + 1) * 19203).map((_, k) => k % 251);
    payloads.set(name, bytes);
    entries.push(await VaultZip.entry(name, new Blob([bytes])));
  }
  const blob = VaultZip.assemble(entries);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer(), { checkCRC32: true });
  assert.deepEqual(Object.keys(zip.files), Array.from(payloads.keys()));
  for (const [name, bytes] of payloads) {
    assert.deepEqual(await zip.file(name).async('uint8array'), bytes);
    assert.equal(zip.file(name)._data.compressedSize, bytes.length);
  }
});
