const active = new Set();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const types = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', avif: 'image/avif' };

async function identify(blob) {
  const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const s = String.fromCharCode(...bytes);
  if (s.startsWith('\xff\xd8\xff')) return 'jpg';
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (s.startsWith('GIF87a') || s.startsWith('GIF89a')) return 'gif';
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'webp';
  if (s.slice(4, 8) === 'ftyp') return /avif|avis/.test(s) ? 'avif' : 'mp4';
  return '';
}

async function fetchMedia(candidates, video) {
  for (const input of new Set(candidates)) {
    const url = PinVault.mediaUrl(input);
    if (!url) continue;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer',
          redirect: 'error', signal: AbortSignal.timeout(90000) });
        if (!response.ok) {
          if (response.status === 429) {
            const delay = Number(response.headers.get('Retry-After'));
            if (attempt < 2) await wait(1000 * (delay > 0 ? delay : 2 ** (attempt + 1)));
            continue;
          }
          if (response.status >= 400 && response.status < 500 && response.status !== 408) break;
          throw new Error('Temporary media error');
        }
        const blob = await response.blob();
        const ext = await identify(blob);
        if (ext && (ext === 'mp4') === video) return { blob: blob.slice(0, blob.size, types[ext]), ext };
        break;
      } catch {
        if (attempt < 2) await wait(450 * 2 ** attempt);
      }
    }
  }
  throw new Error('Media unavailable');
}

async function getMedia(pin, kind) {
  if (kind === 'zip' && pin.videos.length) return fetchMedia(pin.videos, true);
  try { return await fetchMedia(pin.images, false); }
  catch {
    if (!pin.videos.length) throw new Error('Image unavailable');
    return fetchMedia(pin.videos, true);
  }
}

async function bitmapFor(media) {
  if (media.ext !== 'mp4') return createImageBitmap(media.blob);
  const video = document.createElement('video');
  const url = URL.createObjectURL(media.blob);
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('No video frame')), 15000);
      video.onloadeddata = () => { clearTimeout(timeout); resolve(); };
      video.onerror = () => { clearTimeout(timeout); reject(new Error('Couldn’t read video')); };
      video.muted = true;
      video.src = url;
      video.load();
    });
    return await createImageBitmap(video);
  } finally { URL.revokeObjectURL(url); }
}

function canvas(w, h) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return el;
}
function png(el) {
  return new Promise((resolve, reject) => el.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('This image exceeds the browser’s canvas capacity.'));
  }, 'image/png'));
}

class PDF {
  async add(media) {
    const bitmap = await bitmapFor(media);
    try {
      const { width, height } = bitmap;
      const scale = 841.89 / Math.max(width, height);
      const w = width * scale, h = height * scale;
      const orientation = w > h ? 'landscape' : 'portrait';
      let blob = media.blob;
      if (!['jpg', 'png'].includes(media.ext)) {
        const image = canvas(width, height);
        image.getContext('2d').drawImage(bitmap, 0, 0);
        blob = await png(image);
        image.width = image.height = 0;
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!this.doc) {
        this.doc = new jspdf.jsPDF({ unit: 'pt', orientation, format: [w, h], compress: true, putOnlyUsedFonts: true });
      } else this.doc.addPage([w, h], orientation);
      try {
        this.doc.addImage(bytes, media.ext === 'jpg' ? 'JPEG' : 'PNG', 0, 0, w, h, undefined, 'FAST');
      } catch (error) {
        const pages = this.doc.getNumberOfPages();
        if (pages === 1) this.doc = null;
        else this.doc.deletePage(pages);
        throw error;
      }
    } finally { bitmap.close(); }
  }
  output() { return this.doc.output('blob'); }
}

class Moodboard {
  constructor(total) {
    this.total = total;
    this.cols = Math.ceil(Math.sqrt(total));
    this.rows = Math.ceil(total / this.cols);
    // Adjust resolution to fit a single clipboard surface, never omit pins to fit it.
    this.size = Math.min(1000, Math.floor(Math.sqrt(48000000 / (this.rows * this.cols))));
    this.count = 0;
  }
  async add(media) {
    const bitmap = await bitmapFor(media);
    try {
      if (this.total === 1) {
        this.image = canvas(bitmap.width, bitmap.height);
        this.image.getContext('2d').drawImage(bitmap, 0, 0);
        return;
      }
      const size = this.size;
      this.image ||= canvas(this.cols * size, this.rows * size);
      const ctx = this.image.getContext('2d');
      const scale = Math.min((size * .98) / bitmap.width, (size * .98) / bitmap.height);
      const w = bitmap.width * scale, h = bitmap.height * scale;
      const x = (this.count % this.cols) * size + (size - w) / 2;
      const y = Math.floor(this.count / this.cols) * size + (size - h) / 2;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, x, y, w, h);
      this.count++;
    } finally { bitmap.close(); }
  }
  async output() {
    const result = await png(this.image);
    this.image.width = this.image.height = 0;
    return result;
  }
}

async function copyImage(blob, id, post) {
  await VaultDB.put('copy:' + id, blob);
  if (await post('clipboard')) return;
  // Older Chromium versions expose clipboard writes to offscreen documents via a DOM selection.
  const img = document.createElement('img');
  img.src = URL.createObjectURL(blob);
  const selection = getSelection();
  try {
    document.body.append(img);
    await img.decode();
    const range = document.createRange();
    range.selectNode(img);
    selection.removeAllRanges();
    selection.addRange(range);
    if (!document.execCommand('copy')) throw new Error('The browser blocked the clipboard. Try copying again.');
  } finally {
    selection.removeAllRanges();
    URL.revokeObjectURL(img.src);
    img.remove();
  }
}

async function saveFile(blob, post) {
  const url = URL.createObjectURL(blob);
  try {
    await post('save', { blob: url });
    while (await post('downloadState') !== 'complete') await wait(700);
  } finally { URL.revokeObjectURL(url); }
}

async function runExport({ tabId, id, kind }) {
  const post = (type, data) => PinVault.request(type, { tabId, id, ...data });
  try {
    const pins = await VaultDB.get('job:' + id);
    if (!pins?.length) throw new Error('Saved pin data is unavailable. Extract the board again.');
    const total = pins.length, digits = Math.max(3, String(total).length);
    const output = kind === 'pdf' ? new PDF() : kind === 'copy' ? new Moodboard(total) : null;
    const failed = [], entries = [];
    let done = 0, cursor = 0, previous = Promise.resolve();
    const verb = kind === 'zip' ? 'Downloading' : kind === 'pdf' ? 'Preparing PDF' : 'Preparing image';
    // Reserve the next index before fetching. Resolve in board order, keeping at most four media blobs in flight.
    async function worker() {
      while (cursor < total) {
        const index = cursor++;
        const pin = pins[index];
        const serial = pin.serial || String(index + 1).padStart(digits, '0');
        const before = previous;
        let release;
        previous = new Promise(resolve => { release = resolve; });
        const media = await getMedia(pin, kind).catch(() => null);
        await before;
        try {
          if (!media) throw new Error('Media unavailable');
          if (output) await output.add(media);
          else entries.push(await VaultZip.entry(serial + '.' + media.ext, media.blob));
        } catch {
          failed.push([pin.id, serial]);
        } finally {
          done++;
          release();
        }
        await post('update', { done, message: verb + ' ' + done + ' of ' + total + (total === 1 ? ' pin…' : ' pins…') });
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, total) }, worker));
    const count = total - failed.length;
    if (failed.length) await VaultDB.put('failed:' + id, failed);
    if (count) {
      const message = kind === 'copy' ? 'Copying to clipboard…' : 'Saving ' + kind.toUpperCase() + '…';
      await post('update', { done, message });
      const blob = output ? await output.output() : VaultZip.assemble(entries);
      if (!blob?.size) throw new Error('The browser couldn’t build this file. Check available memory and try again.');
      if (kind === 'copy') await copyImage(blob, id, post);
      else await saveFile(blob, post);
    }
    const noun = count === 1 ? ' pin' : ' pins';
    let message = kind === 'copy'
      ? '✓ Copied ' + count + noun + (count > 1 ? ' as one moodboard.' : '.') + ' Paste into Figma.'
      : '✓ Successfully downloaded ' + count + noun + (kind === 'pdf' ? ' as a PDF.' : '.');
    if (failed.length) message = (kind === 'copy' ? 'Copied ' : 'Downloaded ') + count + ' of ' + total + '. ' + failed.length + ' failed.';
    await post('done', { message, failed: failed.length });
  } catch (error) {
    await post('done', { message: error.message || 'Export failed. Try again.', error: true }).catch(() => {});
  } finally { active.delete(id); }
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.target !== 'exporter' || sender.id !== chrome.runtime.id) return;
  if (msg.type === 'probe') respond({ active: active.has(msg.id) });
  if (msg.type === 'start') {
    if (!active.has(msg.id)) {
      active.add(msg.id);
      void runExport(msg);
    }
    respond({ ok: true });
  }
});
