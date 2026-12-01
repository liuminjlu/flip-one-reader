import { noteNames } from './plan.js';

const format = 'flip-one-reading-records';
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const timestamp = value => Number.isFinite(value) && Number.isFinite(new Date(value).getTime());
const string = value => typeof value === 'string';

export function makeBackup(books, notes) {
  const byId = new Map(books.map(({ id, title, format, units, completed, resume, textScale, goal }) =>
    [id, { id, title, format, units, completed, resume, textScale, goal, notes: [] }]));
  for (const note of notes) byId.get(note.bookId)?.notes.push(note);
  return { format, version: 1, books: [...byId.values()] };
}

function validGoal(goal, completed) {
  return goal === null || (goal && timestamp(goal.start) && integer(goal.days, 1, 365) &&
    integer(goal.startUnit, 0, completed) && Array.isArray(goal.marks) &&
    goal.marks.every(mark => mark && timestamp(mark.time) && integer(mark.unit, 1, completed)));
}

function validAnchor(anchor) {
  return anchor == null || (integer(anchor.start, 0, Number.MAX_SAFE_INTEGER) &&
    integer(anchor.end, anchor.start, Number.MAX_SAFE_INTEGER) && string(anchor.quote) &&
    (anchor.rects == null || (Array.isArray(anchor.rects) && anchor.rects.every(rect =>
      rect && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) && rect.w >= 0 && rect.h >= 0))));
}

function validNote(note, book) {
  if (!note || !string(note.id) || !note.id || note.bookId !== book.id || !integer(note.unit, 1, book.units) ||
      !string(note.chapter) || !string(note.kind) || !Object.hasOwn(noteNames, note.kind) || !timestamp(note.date) ||
      !validAnchor(note.anchor) || (note.kind === 'underline' && !note.anchor) ||
      (note.text != null && !string(note.text)) || (note.fragment != null && !string(note.fragment)) ||
      (note.aspect != null && !(Number.isFinite(note.aspect) && note.aspect > 0))) return false;
  if (note.strokes == null) return note.kind !== 'pageInk';
  return Array.isArray(note.strokes) && note.strokes.every(stroke => Array.isArray(stroke) &&
    stroke.every(point => point && [point.x, point.y, point.p].every(n => Number.isFinite(n) && n >= 0 && n <= 1)));
}

export function readBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('文件无法读取，请选择翻一页导出的 JSON 备份。'); }
  if (data?.format !== format) throw new Error('请选择翻一页导出的阅读记录备份。');
  if (data.version !== 1) throw new Error('当前版本无法读取这个备份版本。');
  const invalid = '备份记录不完整，请重新导出。';
  if (!Array.isArray(data.books)) throw new Error(invalid);
  const ids = new Set();
  const noteIds = new Set();
  for (const book of data.books) {
    if (!book || !string(book.id) || !/^[a-f0-9]{64}$/.test(book.id) || ids.has(book.id) ||
        !string(book.title) || !['pdf', 'epub'].includes(book.format) ||
        !integer(book.units, 1, Number.MAX_SAFE_INTEGER) || !integer(book.completed, 0, book.units) ||
        !integer(book.resume, 1, book.units) || !Number.isFinite(book.textScale) ||
        book.textScale < .8 || book.textScale > 1.8 || !validGoal(book.goal, book.completed) ||
        !Array.isArray(book.notes)) throw new Error(invalid);
    ids.add(book.id);
    for (const note of book.notes) {
      if (!validNote(note, book) || noteIds.has(note.id)) throw new Error(invalid);
      noteIds.add(note.id);
    }
  }
  return data.books;
}

export function sameEdition(local, saved) {
  return local?.id === saved.id && local.format === saved.format && local.units === saved.units;
}
