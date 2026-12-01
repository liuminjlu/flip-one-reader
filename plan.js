const dayMillis = 86400000;

function localDay(value) {
  const date = new Date(value);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / dayMillis;
}

function dateForDay(day) {
  const date = new Date(day * dayMillis);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function schedule(book, now = Date.now()) {
  const goal = book.goal;
  if (!goal) return [];
  const start = localDay(goal.start);
  const today = Math.max(localDay(now), start);
  const deadline = start + goal.days - 1;
  const remainingDays = Math.max(1, deadline - today + 1);
  const beforeToday = Math.max(goal.startUnit, ...goal.marks.filter(mark => localDay(mark.time) < today).map(mark => mark.unit));
  const completed = Math.max(beforeToday, book.completed);
  if (today > deadline && beforeToday >= book.units) return [];
  let previous = beforeToday;
  return Array.from({ length: remainingDays }, (_, offset) => {
    const through = previous + Math.ceil(Math.max(0, book.units - previous) / (remainingDays - offset));
    const from = previous + 1;
    const date = dateForDay(today + offset);
    previous = Math.max(through, completed);
    return {
      from, through, date, overdue: today > deadline,
      hasReading: through >= from,
      done: through >= from && completed >= through,
      unitsLeft: Math.max(0, through - Math.max(from - 1, completed)),
    };
  });
}

export function recordReading(book, unit, now = Date.now()) {
  if (!Number.isInteger(unit) || unit <= book.completed || unit > book.units) return false;
  book.completed = unit;
  if (book.goal) {
    const last = book.goal.marks.at(-1);
    if (last && localDay(last.time) === localDay(now)) last.unit = unit;
    else book.goal.marks.push({ time: now, unit });
  }
  return true;
}

export function rangeLabel(book, day) {
  if (!day.hasReading) return '休息日';
  const range = day.from === day.through ? day.from : `${day.from}–${day.through}`;
  return book.format === 'pdf' ? `第 ${range} 页` : `阅读位置 ${range}`;
}

export function chapterFor(book, unit, fragment = '') {
  const exact = fragment && book.outline.find(entry => entry.unit === unit && entry.fragment === fragment);
  return exact?.path || book.chapterLabels?.[unit - 1] ||
    book.outline.findLast(entry => entry.unit <= unit)?.path ||
    (book.format === 'pdf' ? `第 ${unit} 页` : `正文 · ${unit}`);
}

export const noteNames = { bookmark: '书签', underline: '划线', handwritten: '便签', pageInk: '页面笔迹' };

export function groupedNotes(notes) {
  const sorted = [...notes].sort((a, b) => a.unit - b.unit || (a.anchor?.start ?? 0) - (b.anchor?.start ?? 0) || a.date - b.date);
  const groups = new Map();
  for (const note of sorted) {
    if (!groups.has(note.chapter)) groups.set(note.chapter, []);
    groups.get(note.chapter).push(note);
  }
  return [...groups].map(([chapter, rows]) => ({ chapter, notes: rows }));
}
