import { readBackup, sameEdition } from './backup.js';
import { importedBook } from './books.js';

const magic = 'FLIPONE1\n';
const prefixSize = magic.length + 4;

// Concatenate Blob references so iPad need not hold all the original books in JS memory.
export function packShelf({ records, files }) {
  const originals = records.books.map((book, i) => {
    const file = files[i];
    if (!(file instanceof Blob) || !file.size) throw new Error('书架中有原书文件缺失，无法导出完整书架。');
    return { name: file.name || book.title + '.' + book.format, size: file.size };
  });
  const header = new TextEncoder().encode(JSON.stringify({ records, originals }));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, header.length);
  return new Blob([magic, length, header, ...files], { type: 'application/octet-stream' });
}

export async function unpackShelf(blob) {
  const invalid = '书架备份不完整或格式不符，请从旧书架重新导出。';
  if (blob.size < prefixSize || await blob.slice(0, magic.length).text() !== magic) throw new Error(invalid);
  const size = new DataView(await blob.slice(magic.length, prefixSize).arrayBuffer()).getUint32(0);
  let offset = prefixSize + size;
  if (offset > blob.size) throw new Error(invalid);
  let header;
  try { header = JSON.parse(await blob.slice(prefixSize, offset).text()); }
  catch { throw new Error(invalid); }
  const records = readBackup(JSON.stringify(header?.records));
  if (!Array.isArray(header.originals) || header.originals.length !== records.length) throw new Error(invalid);
  const originals = new Map();
  for (const [i, record] of records.entries()) {
    const item = header.originals[i];
    if (!item || typeof item.name !== 'string' || !Number.isSafeInteger(item.size) ||
        item.size < 1 || item.size > blob.size - offset) throw new Error(invalid);
    const name = item.name.toLowerCase().endsWith('.' + record.format) ? item.name : record.title + '.' + record.format;
    // WebKit can lose a file-backed slice's offset when it persists a File in IndexedDB.
    // Give each original independent backing bytes before validating and storing it.
    const bytes = await blob.slice(offset, offset + item.size).arrayBuffer();
    const file = new File([bytes], name, {
      type: record.format === 'pdf' ? 'application/pdf' : 'application/epub+zip',
    });
    offset += item.size;
    const book = await importedBook(file);
    if (!sameEdition(book, record)) throw new Error(invalid);
    if (Number.isSafeInteger(record.created) && record.created >= 0) book.created = record.created;
    originals.set(book.id, { book, file });
  }
  if (offset !== blob.size) throw new Error(invalid);
  return { records, originals };
}
