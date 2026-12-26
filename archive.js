// JSZip writes each STORE entry. Keep the original payload as a Blob so that processing
// a board never needs a single ArrayBuffer the size of the entire archive.
(() => {
  const max32 = 0xffffffff;
  const u16 = (view, at, n) => view.setUint16(at, n, true);
  const u32 = (view, at, n) => view.setUint32(at, n, true);
  const u64 = (view, at, n) => view.setBigUint64(at, BigInt(n), true);
  const reserve = size => new DataView(new ArrayBuffer(size));

  async function entry(name, blob) {
    const zip = new JSZip();
    zip.file(name, await blob.arrayBuffer(), { compression: 'STORE' });
    const stream = zip.generateInternalStream({ type: 'uint8array', compression: 'STORE' });
    // The local header is first, followed by unchanged data, the directory record and the end marker.
    let header, last, directory;
    await new Promise((resolve, reject) => {
      stream.on('data', bytes => {
        if (!header) header = bytes;
        directory = last;
        last = bytes;
      }).on('error', reject).on('end', resolve).resume();
    });
    if (new DataView(header.buffer, header.byteOffset).getUint32(0, true) !== 0x04034b50 ||
        new DataView(directory.buffer, directory.byteOffset).getUint32(0, true) !== 0x02014b50 ||
        new DataView(directory.buffer, directory.byteOffset).getUint32(20, true) !== blob.size) {
      throw new Error('Could not safely package this file.');
    }
    return { local: new Blob([header, blob]), directory };
  }

  function centralRecord(directory, offset) {
    const view = new DataView(directory.buffer, directory.byteOffset);
    if (offset < max32) {
      u32(view, 42, offset);
      return directory;
    }
    // JSZip's individual offsets are 32-bit. Use ZIP64 when the combined file grows past them.
    u16(view, 6, 45);
    u32(view, 42, max32);
    u16(view, 30, view.getUint16(30, true) + 12);
    const extra = reserve(12);
    u16(extra, 0, 1);
    u16(extra, 2, 8);
    u64(extra, 4, offset);
    return new Blob([directory, extra]);
  }

  function endRecords(count, offset, size) {
    const wide = count >= 65535 || offset >= max32 || size >= max32;
    const records = [];
    if (wide) {
      const end = reserve(56);
      u32(end, 0, 0x06064b50);
      u64(end, 4, 44);
      u16(end, 12, 45);
      u16(end, 14, 45);
      u64(end, 24, count);
      u64(end, 32, count);
      u64(end, 40, size);
      u64(end, 48, offset);
      const locator = reserve(20);
      u32(locator, 0, 0x07064b50);
      u64(locator, 8, offset + size);
      u32(locator, 16, 1);
      records.push(end, locator);
    }
    const end = reserve(22);
    u32(end, 0, 0x06054b50);
    u16(end, 8, Math.min(65535, count));
    u16(end, 10, Math.min(65535, count));
    u32(end, 12, Math.min(max32, size));
    u32(end, 16, Math.min(max32, offset));
    records.push(end);
    return records;
  }

  function assemble(entries) {
    const parts = [], directory = [];
    let offset = 0;
    for (const entry of entries) {
      directory.push(centralRecord(entry.directory, offset));
      parts.push(entry.local);
      offset += entry.local.size;
    }
    const central = new Blob(directory);
    return new Blob([...parts, central, ...endRecords(parts.length, offset, central.size)], { type: 'application/zip' });
  }
  globalThis.VaultZip = { entry, assemble };
})();
