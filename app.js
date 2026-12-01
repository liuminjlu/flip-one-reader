import * as store from './store.js';
import { importedBook, openBook } from './books.js';
import { chapterFor, groupedNotes, noteNames, rangeLabel, recordReading, schedule } from './plan.js';
import { anchorFromPen, drawingImage, inkCanvas, notePad, paintStrokes, paintUnderlines, penPoint, rectsForAnchor, selectionAnchor } from './ink.js';
import { exportBookNotes } from './export.js';
import { readBackup, sameEdition } from './backup.js';
import { packShelf, unpackShelf } from './shelf.js';

const $ = id => document.getElementById(id);
const library = $('library');
const modal = $('modal');
const stage = $('reader-stage');
const content = $('reader-content');
const scroller = $('reader-scroll');
const input = $('book-input');
const dates = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
let allBooks = [];
let shelfOnly = false;
let importing = false;
let reader;
let opening = 0;
let mode = 'read';
let gesture;
let lastSelection;
let notes = [];
let frame;
let toastTimer;
let modalCleanup = () => {};

function elem(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key in element && !key.startsWith('aria-')) element[key] = value;
    else element.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child != null) element.append(child);
  return element;
}

function button(label, action, style = 'outline', attributes = {}) {
  const element = elem('button', { type: 'button', class: `button ${style}`, text: label, ...attributes });
  element.addEventListener('click', () => act(action));
  return element;
}

function act(action) { Promise.resolve().then(action).catch(report); }

function listen(id, action) { $(id).addEventListener('click', () => act(action)); }

function notice(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2600);
}

function report(error) {
  console.error(error);
  const message = error?.name === 'QuotaExceededError'
    ? '设备存储空间不足。请释放空间后重试。'
    : error?.message || '操作没有完成，请再试一次。';
  if (modal.open) {
    const alert = modal.querySelector('[role="alert"]');
    if (alert) { alert.hidden = false; alert.textContent = message; return; }
  }
  notice(message);
}

function seal() {
  return elem('span', { class: 'seal', role: 'img', 'aria-label': '小草莓完成章' },
    elem('img', { src: './strawberry.png', alt: '' }));
}

function cover(book) {
  return elem('span', { class: `format-cover ${book.format}`, text: book.format.toUpperCase(), 'aria-hidden': 'true' });
}

function keepSelection(element) {
  element.addEventListener('pointerdown', event => {
    if (lastSelection && event.button === 0) event.preventDefault();
  });
}

function renderLibrary() {
  const now = new Date();
  const scheduled = allBooks.map(book => ({ book, day: schedule(book, now)[0] })).filter(item => item.day?.hasReading);
  scheduled.sort((a, b) => Number(a.day.done) - Number(b.day.done));
  const done = scheduled.filter(item => item.day.done).length;
  $('today-area').hidden = shelfOnly;
  $('today-tab').classList.toggle('active', !shelfOnly);
  $('today-tab').setAttribute('aria-pressed', String(!shelfOnly));
  $('shelf-tab').classList.toggle('active', shelfOnly);
  $('shelf-tab').setAttribute('aria-pressed', String(shelfOnly));
  $('today-date').textContent = dates.format(now);
  $('today-status').textContent = scheduled.length ? `今天的阅读进度 · ${done} / ${scheduled.length} 本` : '挑一本书，为它排个阅读计划。';
  $('today-progress').hidden = !scheduled.length;
  $('today-progress').max = Math.max(1, scheduled.length);
  $('today-progress').value = done;
  $('today-plans').replaceChildren(...(scheduled.length ? scheduled.map(({ book, day }) =>
    elem('article', { class: 'plan-row' }, cover(book),
      elem('div', { class: 'details' }, elem('strong', { text: book.title }),
        elem('small', { text: (day.done ? '今日已读完 · ' : '') + rangeLabel(book, day) + (day.overdue ? ' · 已到期' : '') })),
      day.done ? seal() : button(book.completed || book.resume > 1 ? '继续读' : '开始读', () => launchReader(book.id), 'blush'))
  ) : [elem('p', { class: 'empty', text: allBooks.length
    ? '在书卡上点「计划」，为一本书设定阅读天数。'
    : '导入一本书，就能安排每天读多少。' })]));
  const grid = $('book-grid');
  $('book-count').textContent = allBooks.length ? `${allBooks.length} 本` : '';
  if (!allBooks.length) {
    grid.replaceChildren(elem('div', { class: 'empty shelf' },
      elem('strong', { text: '书架还是空的' }), elem('p', { text: '从「文件」导入 PDF 或 EPUB。' }),
      button(importing ? '正在导入…' : '选一本书', () => input.click(), 'blush', { disabled: importing })));
  } else {
    grid.replaceChildren(...allBooks.map(book => {
      const opener = button('', () => launchReader(book.id), 'plain', { class: 'book-open', 'aria-label': `打开 ${book.title}` });
      opener.append(cover(book), elem('div', { class: 'book-details' },
        elem('strong', { class: 'book-name', text: book.title }),
        elem('small', { text: book.author || (book.resume > 1 ? '继续阅读' : '打开阅读') })));
      return elem('article', { class: 'book-card' }, opener,
        elem('progress', { max: book.units, value: book.completed, 'aria-label': '已记录阅读进度' }),
        elem('div', { class: 'book-actions' },
          elem('span', { class: 'book-percent', text: `${Math.round(book.completed / book.units * 100)}%` }),
          button('计划', () => showPlan(book.id), 'outline', { 'aria-label': `${book.title} 阅读计划` }),
          button('笔记本', () => showNotebook(book.id), 'outline', { 'aria-label': `${book.title} 笔记本` })));
    }));
  }
  for (const action of document.querySelectorAll('[data-import]')) {
    action.disabled = importing;
    action.textContent = importing ? '正在导入…' : '＋ 导入书籍';
  }
}

async function refreshLibrary() {
  allBooks = (await store.books()).sort((a, b) => b.created - a.created);
  renderLibrary();
}

function modalShell(title, body, controls = []) {
  modalCleanup();
  modalCleanup = () => {};
  body.classList.add('modal-body');
  body.prepend(elem('p', { role: 'alert', class: 'empty', hidden: true }));
  $('modal-content').replaceChildren(elem('div', { class: 'modal-header' },
    elem('h2', { text: title, id: 'modal-label' }), ...controls,
    button('关闭', () => modal.close())), body);
  modal.setAttribute('aria-labelledby', 'modal-label');
  if (!modal.open) modal.showModal();
}

modal.addEventListener('close', () => { modalCleanup(); modalCleanup = () => {}; });

async function showPlan(id) {
  const book = await store.findBook(id);
  const form = elem('form');
  const number = elem('input', { type: 'number', id: 'goal-days', min: 1, max: 365, value: book.goal?.days ?? 7, required: true, inputMode: 'numeric' });
  const preview = elem('div', { class: 'daily-list', 'aria-live': 'polite' });
  const hint = elem('p', { class: 'muted' });
  const save = elem('button', { class: 'button primary', type: 'submit', text: '保存计划' });
  const presets = [3, 7, 14, 30].map(days => button(`${days} 天`, () => {
    number.value = days;
    populate(true);
  }, 'blush'));
  function populate(changed) {
    const days = Number(number.value);
    const valid = Number.isInteger(days) && days >= 1 && days <= 365 && book.completed < book.units;
    save.disabled = !valid || (!changed && !!book.goal);
    const goal = changed || !book.goal ? { start: Date.now(), startUnit: book.completed, days, marks: [] } : book.goal;
    const rows = valid || (!changed && book.goal) ? schedule({ ...book, goal }) : [];
    hint.textContent = valid || (!changed && book.goal)
      ? (changed || !book.goal ? '计划预览' : '当前计划') + (rows.length && !rows[0].overdue ? ` · ${shortDate.format(rows.at(-1).date)}读完` : '')
      : (book.completed >= book.units ? '这本书已经读完了。' : '请输入 1 到 365 天。');
    preview.replaceChildren(...rows.map((day, index) =>
      elem('div', {}, elem('strong', { text: index === 0 ? '今天' : shortDate.format(day.date) }),
        elem('span', {}, elem('span', { text: rangeLabel(book, day) }),
          day.hasReading && book.outline.length ? elem('small', { text: chapterFor(book, day.through) }) : null),
        day.done ? seal() : (day.overdue ? elem('small', { text: '已到期' }) : null))));
  }
  number.addEventListener('input', () => populate(true));
  form.addEventListener('submit', event => {
    event.preventDefault();
    act(async () => {
      const days = Number(number.value);
      if (!Number.isInteger(days) || days < 1 || days > 365 || save.disabled) return;
      const updated = await store.updateBook(id, item => {
        item.goal = { start: Date.now(), startUnit: item.completed, days, marks: [] };
      });
      if (reader?.book.id === id) { reader.book = updated; updateReaderHeader(); }
      await refreshLibrary();
      modal.close();
      notice('阅读计划已保存');
    });
  });
  form.append(elem('p', { text: book.title }), elem('div', { class: 'form-line' },
    elem('label', { htmlFor: 'goal-days', text: '计划' }), number, '天读完'),
    elem('div', { class: 'modal-actions' }, presets, save), hint, preview);
  populate(false);
  modalShell('阅读计划', form);
}

function showInstall() {
  modalShell('添加到 iPad 主屏幕', elem('div', {},
    elem('ol', {},
      elem('li', { text: '用 Safari 打开翻一页。' }),
      elem('li', { text: '打开 Safari 的分享菜单，选「添加到主屏幕」。' }),
      elem('li', { text: '打开「作为网页 App 打开」，再点「添加」。' })),
    elem('p', { class: 'muted', text: '回到主屏幕，联网点开草莓图标。等书架底部显示「离线阅读已就绪」，再导入 PDF 或 EPUB。' }),
    elem('p', { class: 'muted', text: '书籍和批注保存在当前入口的本机存储中。' })));
}

function showBackup() {
  const picker = elem('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const status = elem('p', { role: 'status', class: 'muted' });
  const download = elem('a', { class: 'button primary', text: '下载备份文件', hidden: true });
  let objectURL;
  async function prepareDownload(whole) {
    save.disabled = saveShelf.disabled = true;
    download.hidden = true;
    status.textContent = whole ? '正在打包原书和阅读记录…' : '正在整理阅读记录…';
    try {
      const shelf = whole ? await store.exportShelf() : null;
      const backup = shelf?.records ?? await store.exportRecords();
      const file = whole ? packShelf(shelf) : new Blob([JSON.stringify(backup)], { type: 'application/json' });
      if (!body.isConnected || !modal.open) return;
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = URL.createObjectURL(file);
      download.href = objectURL;
      const day = new Date().toISOString().slice(0, 10);
      download.download = whole ? '翻一页-完整书架-' + day + '.flipone' : '翻一页-阅读记录-' + day + '.json';
      download.textContent = whole ? '下载完整书架' : '下载备份文件';
      download.hidden = false;
      status.textContent = `已整理 ${backup.books.length} 本，请下载并保存到「文件」。`;
      download.focus();
    } finally { save.disabled = saveShelf.disabled = false; }
  }
  const save = button('导出阅读记录', () => prepareDownload(false), 'outline', { disabled: !allBooks.length });
  const saveShelf = button('导出完整书架', () => prepareDownload(true), 'blush', { disabled: !allBooks.length });
  let wholeShelf;
  function choose(whole) {
    wholeShelf = whole;
    picker.accept = whole ? '' : '.json,application/json';
    picker.click();
  }
  const restore = button('恢复阅读记录', () => choose(false));
  const importShelf = button('导入完整书架', () => choose(true));
  picker.addEventListener('change', () => act(async () => {
    const [file] = picker.files;
    picker.value = '';
    if (!file) return;
    restore.disabled = importShelf.disabled = true;
    status.textContent = '正在核对书籍…';
    try {
      if (wholeShelf) {
        const shelf = await unpackShelf(file);
        if (body.isConnected && modal.open) showRestorePreview(shelf.records, [], shelf.originals);
        return;
      }
      const records = readBackup(await file.text());
      const books = new Map((await store.books()).map(book => [book.id, book]));
      if (!body.isConnected || !modal.open) return;
      const matched = records.filter(book => sameEdition(books.get(book.id), book));
      const missing = records.filter(book => !sameEdition(books.get(book.id), book));
      showRestorePreview(matched, missing);
    } finally {
      restore.disabled = importShelf.disabled = false;
      status.textContent = '';
    }
  }));
  const body = elem('div', {},
    elem('p', { text: '换网址或设备时，用一个书架文件搬走所有原书、阅读进度、书签和批注。请将文件保存在自己的设备上。' }),
    elem('div', { class: 'modal-actions' }, saveShelf, importShelf),
    elem('p', { text: '如果两边已有相同原书，也可以只导出或恢复阅读记录 JSON。它包含进度、计划、字号和批注。' }),
    elem('div', { class: 'modal-actions' }, save, download, restore), picker, status);
  modalShell('备份与恢复', body);
  modalCleanup = () => { if (objectURL) URL.revokeObjectURL(objectURL); };
}

function showRestorePreview(matched, missing, originals) {
  const body = elem('div', {}, elem('p', { text: originals ? `已核验 ${matched.length} 本原书及阅读记录。` : `已匹配 ${matched.length} 本，未匹配 ${missing.length} 本。` }));
  if (matched.length) {
    body.append(elem('ul', {}, matched.map(book => elem('li', { text: `${book.title} · ${book.notes.length} 条批注` }))),
      elem('p', { text: '确认后，以上书籍的续读位置、已读进度、计划和字号将采用备份值。新增批注会并入笔记本，同一条批注保留本机版本。' }));
  }
  if (missing.length) body.append(elem('p', { text: '以下书籍请先导入同一版本，再选择此备份。' }),
    elem('ul', {}, missing.map(book => elem('li', { text: book.title }))));
  const confirm = button('确认恢复', async () => {
    confirm.disabled = true;
    confirm.textContent = '正在恢复…';
    try {
      const summary = await store.restoreRecords(matched, originals);
      await refreshLibrary();
      const message = `已恢复 ${summary.matched} 本，新增 ${summary.added} 条批注，保留 ${summary.kept} 条已有批注。`;
      if (body.isConnected && modal.open) {
        const skipped = [...missing.map(book => book.title), ...summary.missing];
        modalShell('恢复完成', elem('div', {}, elem('p', { text: message }),
          skipped.length ? elem('p', { text: '未恢复：' + skipped.join('、') }) : null));
      } else notice(message);
    } finally { confirm.disabled = false; confirm.textContent = '确认恢复'; }
  }, 'primary', { disabled: !matched.length });
  body.append(elem('div', { class: 'modal-actions' }, confirm, button('返回', showBackup)));
  modalShell('核对备份', body);
}

function closeReader() {
  opening++;
  const previous = reader;
  reader = undefined;
  if (previous) act(() => previous.engine.dispose());
  lastSelection = undefined;
  gesture = undefined;
  notes = [];
  content.replaceChildren();
  $('quote-focus').replaceChildren();
  $('reader').hidden = true;
  library.hidden = false;
  document.body.classList.remove('reading');
  act(refreshLibrary);
}

async function launchReader(id, location) {
  const version = ++opening;
  if (reader?.book.id === id) {
    if (location) await moveReader(location.unit, location);
    return;
  }
  const previous = reader;
  reader = undefined;
  if (previous) await previous.engine.dispose();
  library.hidden = true;
  $('reader').hidden = false;
  document.body.classList.add('reading');
  if (!history.state?.flipReader) history.pushState({ flipReader: true }, '');
  $('reader-status').textContent = '正在打开书籍…';
  stage.hidden = true;
  $('reader-book-title').textContent = '';
  $('reader-chapter-title').textContent = '';
  for (const key of ['next-unit', 'previous-unit', 'mark-read', 'reader-toc', 'reader-bookmark', 'reader-note', 'reader-notebook']) $(key).disabled = true;
  try {
    const [book, file, list] = await Promise.all([store.findBook(id), store.fileFor(id), store.notesFor(id)]);
    if (!book || !file) throw new Error('找不到这本书，请在书架重新导入。');
    const engine = await openBook(book.format, new Uint8Array(await file.arrayBuffer()), book.title);
    if (version !== opening) { await engine.dispose(); return; }
    reader = { book, engine, unit: 0, generation: 0, root: null, scrollVersion: 0 };
    notes = list;
    await moveReader(location?.unit ?? book.resume, location);
  } catch (error) {
    if (version === opening) {
      report(error);
      $('reader-status').textContent = error.message || '打开失败，请返回书架后重试。';
    }
  }
}

function updateReaderHeader() {
  if (!reader) return;
  const { book, unit } = reader;
  $('reader-book-title').textContent = book.title;
  $('reader-chapter-title').textContent = chapterFor(book, unit, reader.chapterFragment);
  $('reader-position').textContent = book.format === 'pdf' ? `第 ${unit} / ${book.units} 页` : `位置 ${unit} / ${book.units}`;
  $('previous-unit').textContent = book.format === 'pdf' ? '上一页' : '上一节';
  $('next-unit').textContent = book.format === 'pdf' ? '下一页' : '下一节';
  $('previous-unit').disabled = unit <= 1;
  $('next-unit').disabled = unit >= book.units;
  $('mark-read').disabled = !reader.root || book.completed >= unit;
  for (const key of ['reader-toc', 'reader-bookmark', 'reader-note', 'reader-notebook']) $(key).disabled = !reader.root;
  $('text-sizing').hidden = book.format !== 'epub';
  document.querySelector('[data-mode="ink"]').hidden = book.format !== 'pdf';
  const day = schedule(book)[0];
  let detail;
  if (day?.done) detail = [seal(), elem('span', { text: '今日已完成' })];
  else if (day?.hasReading) detail = [elem('span', { text: `今天读到${book.format === 'pdf' ? '第 ' : '位置 '}${day.through}${book.format === 'pdf' ? ' 页' : ''}` })];
  $('reader-completion').replaceChildren(...(detail ?? []));
}

function setMode(next) {
  mode = next;
  stage.dataset.mode = mode;
  gesture = undefined;
  for (const item of $('reader-tools').querySelectorAll('[data-mode]')) {
    const active = item.dataset.mode === mode;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  }
  $('mode-hint').textContent = mode === 'underline' ? 'Pencil 沿字划过，手指可滚动' : mode === 'ink' ? 'Pencil 页上手写，手指可滚动' : '';
  repaintSoon();
}

async function moveReader(unit, destination, { resizing = false } = {}) {
  if (!reader || unit < 1 || unit > reader.book.units) return;
  const current = reader;
  const version = ++current.generation;
  const previousScroll = resizing ? scroller.scrollTop : 0;
  current.unit = unit;
  current.chapterFragment = destination?.fragment ?? (resizing ? current.chapterFragment : '');
  current.root = null;
  lastSelection = undefined;
  gesture = undefined;
  window.getSelection()?.removeAllRanges();
  $('quote-focus').replaceChildren();
  $('reader-status').textContent = '正在排版…';
  if (!resizing) setMode('read');
  stage.hidden = false;
  const width = Math.max(1, Math.min(880, scroller.clientWidth - 20));
  current.layoutWidth = width;
  updateReaderHeader();
  try {
    const root = await current.engine.render(unit, content, current.book.textScale, width);
    if (current !== reader || version !== current.generation || !root) return;
    current.root = root;
    $('reader-status').textContent = '';
    scroller.scrollTop = previousScroll;
    if (destination?.fragment) jumpFragment(destination.fragment);
    if (destination?.anchor) flashQuote(destination.anchor);
    repaintSoon();
    updateReaderHeader();
    if (!resizing) await store.updateBook(current.book.id, book => { book.resume = unit; });
  } catch (error) {
    if (current === reader && version === current.generation) {
      $('reader-status').textContent = '无法显示当前位置，请翻页重试。';
      report(error);
    }
  }
}

function jumpFragment(fragment) {
  const target = Array.from(content.querySelectorAll('[data-book-anchor]')).find(item => item.dataset.bookAnchor === fragment);
  if (target) target.scrollIntoView({ block: 'start' });
}

function flashQuote(anchor) {
  const rect = stage.getBoundingClientRect();
  const positions = rectsForAnchor(reader.root, anchor, rect);
  if (!positions.length) return;
  const markers = positions.map(item => {
    const marker = elem('div', { class: 'anchor-flash' });
    Object.assign(marker.style, { left: `${item.x * 100}%`, top: `${item.y * 100}%`,
      width: `${item.w * 100}%`, height: `${item.h * 100}%` });
    return marker;
  });
  $('quote-focus').replaceChildren(...markers);
  const scrollArea = scroller.getBoundingClientRect();
  scroller.scrollTop += rect.top + positions[0].y * rect.height - scrollArea.top - 85;
  setTimeout(() => markers.forEach(marker => marker.remove()), 1900);
}

function repaintSoon() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = undefined;
    if (!reader?.root || stage.hidden) return;
    const bounds = stage.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const context = inkCanvas($('annotation-layer'), bounds.width, bounds.height);
    for (const note of notes) {
      if (note.unit !== reader.unit) continue;
      if (note.kind === 'pageInk') paintStrokes(context, note.strokes, bounds.width, bounds.height);
      if (note.kind === 'underline') paintUnderlines(context, rectsForAnchor(reader.root, note.anchor, bounds), bounds.width, bounds.height);
    }
    if (gesture?.points?.length) paintStrokes(context, [gesture.points], bounds.width, bounds.height, '#a94060', mode === 'underline' ? 2 : 2.4);
  });
}

new ResizeObserver(repaintSoon).observe(stage);
new ResizeObserver(() => {
  if (!reader?.root) return;
  const width = Math.max(1, Math.min(880, scroller.clientWidth - 20));
  if (reader.book.format === 'pdf' && Math.abs(width - reader.layoutWidth) > 1) {
    act(() => moveReader(reader.unit, null, { resizing: true }));
  }
}).observe(scroller);

function selectionChapter(anchor) {
  const { book, unit, root } = reader;
  if (!anchor || book.format !== 'epub') return chapterFor(book, unit, reader.chapterFragment);
  const candidates = book.outline.filter(entry => entry.unit === unit && entry.fragment);
  let picked;
  for (const node of root.querySelectorAll('[data-book-anchor]')) {
    const entry = candidates.find(item => item.fragment === node.dataset.bookAnchor);
    if (!entry) continue;
    const before = document.createRange();
    before.selectNodeContents(root);
    before.setEndBefore(node);
    if (before.toString().length <= anchor.start) picked = entry.path;
  }
  return picked || chapterFor(book, unit, reader.chapterFragment);
}

function createNote(kind, anchor) {
  return { id: crypto.randomUUID(), bookId: reader.book.id, unit: reader.unit,
    chapter: selectionChapter(anchor), fragment: reader.chapterFragment,
    kind, anchor, date: Date.now() };
}

function refreshCurrentNotes(id) {
  return store.notesFor(id).then(updated => {
    if (reader?.book.id === id) { notes = updated; repaintSoon(); }
  });
}

async function writeMark(kind, anchor = lastSelection) {
  if (!reader?.root) return;
  if (kind === 'underline' && !anchor) {
    notice('请长按选中文字，或开启 Pencil 划线后沿一行字划过去。');
    return;
  }
  const note = createNote(kind, anchor);
  await store.saveNote(note);
  await refreshCurrentNotes(note.bookId);
  lastSelection = undefined;
  window.getSelection()?.removeAllRanges();
  notice(kind === 'bookmark' ? '已加书签' : '已划线');
}

document.addEventListener('selectionchange', () => {
  if (!reader?.root || mode !== 'read' || modal.open) return;
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const anchor = selectionAnchor(reader.root, selection.getRangeAt(0), stage.getBoundingClientRect(), reader.book.format);
  if (anchor) lastSelection = anchor;
});
for (const id of ['reader-note','reader-bookmark','selection-underline']) keepSelection($(id));
content.addEventListener('click', event => {
  const link = event.target.closest('[data-book-link]');
  if (!link) return;
  event.preventDefault();
  if (reader && mode === 'read') {
    const target = reader.engine.link?.(link.dataset.bookLink);
    if (target) act(() => moveReader(target.unit, target));
    else notice('此图书内链接没有找到正文位置。');
  }
});

stage.addEventListener('pointerdown', event => {
  if (!reader?.root || mode === 'read' || gesture || (event.pointerType === 'mouse' && event.button !== 0)) return;
  event.preventDefault();
  stage.setPointerCapture(event.pointerId);
  const bounds = stage.getBoundingClientRect();
  gesture = event.pointerType === 'touch'
    ? { id: event.pointerId, scroll: true, left: scroller.scrollLeft, top: scroller.scrollTop, x: event.clientX, y: event.clientY }
    : { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, points: [penPoint(event, bounds)], book: reader.book, unit: reader.unit };
  repaintSoon();
});
stage.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  if (gesture.scroll) {
    scroller.scrollTop = gesture.top + gesture.y - event.clientY;
    scroller.scrollLeft = gesture.left + gesture.x - event.clientX;
    return;
  }
  const bounds = stage.getBoundingClientRect();
  const points = event.getCoalescedEvents?.() ?? [];
  gesture.points.push(...(points.length ? points : [event]).map(point => penPoint(point, bounds)));
  repaintSoon();
});
stage.addEventListener('pointercancel', event => {
  if (gesture?.id === event.pointerId) { gesture = undefined; repaintSoon(); }
});
stage.addEventListener('pointerup', event => {
  if (!reader?.root || gesture?.id !== event.pointerId) return;
  const end = gesture;
  gesture = undefined;
  repaintSoon();
  if (end.scroll || end.unit !== reader.unit || end.book.id !== reader.book.id) return;
  const bounds = stage.getBoundingClientRect();
  if (mode === 'underline') {
    const anchor = anchorFromPen(reader.root, end.start, { x: event.clientX, y: event.clientY }, bounds, reader.book.format);
    if (anchor) { act(() => writeMark('underline', anchor)); return; }
    if (reader.book.format === 'epub' || reader.root.textContent.trim()) {
      notice('没有捕捉到文字，请沿同一行再划一次。');
      return;
    }
  }
  end.points.push(penPoint(event, bounds));
  const note = createNote('pageInk', null);
  note.id = `${note.bookId}-ink-${note.unit}`;
  note.aspect = bounds.width / bounds.height;
  act(async () => {
    await store.changeNote(note.id, old => ({ ...(old ?? note), strokes: [...(old?.strokes ?? []), end.points] }));
    await refreshCurrentNotes(note.bookId);
  });
});

async function showNotebook(id, filter = '') {
  const [book, list] = await Promise.all([store.findBook(id), store.notesFor(id)]);
  if (!book) return;
  const body = elem('div', {}, elem('p', { class: 'muted', text: `${book.title} · ${list.length} 条批注` }));
  const chips = [['', '全部'], ...Object.entries(noteNames)];
  body.append(elem('div', { class: 'filters', 'aria-label': '批注筛选' }, chips.map(([key, name]) =>
    button(name, () => showNotebook(id, key), filter === key ? 'primary' : 'blush', { 'aria-pressed': String(filter === key) }))));
  const shown = list.filter(note => !filter || filter === note.kind);
  if (!shown.length) body.append(elem('p', { class: 'empty', text: filter ? '这里还没有这种批注。' : '阅读时划线、加书签或写张便签，都会收在这里。' }));
  for (const section of groupedNotes(shown)) {
    body.append(elem('h3', { class: 'section-label', text: section.chapter }));
    for (const note of section.notes) {
      const position = book.format === 'pdf' ? `第 ${note.unit} 页` : `位置 ${note.unit}`;
      const image = drawingImage(note.strokes ?? [], note.aspect);
      body.append(elem('article', { class: 'note-card' },
        elem('div', { class: 'note-top' }, noteNames[note.kind], elem('small', { text: position })),
        note.anchor?.quote ? elem('blockquote', { class: note.kind === 'underline' ? 'quoted-underline' : '', text: note.anchor.quote }) : null,
        note.text ? elem('div', { class: 'note-body', text: note.text }) : null,
        image ? elem('img', { class: 'note-image', src: image.toDataURL(), alt: '手写笔迹' }) : null,
        elem('div', { class: 'modal-actions' },
          button('回到原文', async () => { modal.close(); await launchReader(id, note); }, 'blush'),
          note.kind === 'handwritten' ? button('编辑便签', () => editNote(book, note, () => showNotebook(id, filter)), 'plain') : null,
          button('删除', () => {
            const prompt = elem('div', {}, elem('p', { text: '删除这条批注？' }),
              elem('div', { class: 'modal-actions' },
                button('返回笔记本', () => showNotebook(id, filter)),
                button('删除批注', async () => {
                  await store.removeNote(note.id);
                  await refreshCurrentNotes(id);
                  await showNotebook(id, filter);
                }, 'primary')));
            modalShell('删除批注', prompt);
          }, 'plain'))));
    }
  }
  modalShell('笔记本', body, [button('导出 PDF', () => exportBookNotes(book, list), 'primary', { disabled: !list.length })]);
}

function editNote(book, note, afterSave = () => modal.close()) {
  const canvas = elem('canvas', { class: 'note-pad', 'aria-label': '手写区域' });
  const typed = elem('textarea', { id: 'note-text', value: note.text ?? '', rows: 2, placeholder: '也可以在这里输入文字' });
  const body = elem('div', {},
    elem('p', { class: 'muted', text: note.chapter }),
    note.anchor?.quote ? elem('blockquote', { class: 'quote', text: note.anchor.quote }) : null,
    canvas, elem('div', { class: 'modal-actions' },
      button('撤销一笔', () => pad.undo(), 'blush'), button('清空笔迹', () => pad.clear(), 'plain')),
    elem('label', { htmlFor: 'note-text', text: '文字备注' }), typed);
  const save = button('保存便签', async () => {
    const text = typed.value.trim();
    if (!text && !pad.strokes.length) throw new Error('写一笔或输入文字，就能保存便签。');
    await store.saveNote({ ...note, text, strokes: pad.strokes, aspect: pad.aspect() });
    await refreshCurrentNotes(book.id);
    await afterSave();
    notice('便签已保存');
  }, 'primary');
  modalShell('手写便签', body, [save]);
  const pad = notePad(canvas, note.strokes);
  modalCleanup = () => pad.dispose();
}

function showContents() {
  const { book, unit } = reader;
  const body = elem('div');
  if (book.outline.length) {
    const links = book.outline.map(entry => {
      const go = button(entry.title, () => { modal.close(); return moveReader(entry.unit, entry); }, 'outline', { class: 'toc-item' });
      go.style.paddingLeft = `${12 + Math.min(8, entry.depth) * 14}px`;
      return go;
    });
    body.append(elem('nav', { class: 'toc-list', 'aria-label': '章节目录' }, links));
  } else {
    body.append(elem('p', { text: book.format === 'pdf' ? '这份 PDF 没有内置目录。' : '这本 EPUB 没有目录。' }));
  }
  const number = elem('input', { id: 'jump-unit', type: 'number', min: 1, max: book.units, value: unit, required: true });
  body.append(elem('div', { class: 'form-line' },
    elem('label', { htmlFor: 'jump-unit', text: book.format === 'pdf' ? '页码' : '阅读位置' }), number,
    button('跳转', () => {
      const target = Number(number.value);
      if (!number.checkValidity() || !Number.isInteger(target)) throw new Error(`请输入 1 到 ${book.units}。`);
      modal.close();
      return moveReader(target);
    }, 'blush')));
  modalShell('目录', body);
}

async function markRead() {
  if (!reader?.root) return;
  const { book, unit } = reader;
  const target = await store.updateBook(book.id, item => { recordReading(item, unit); });
  if (!target) return;
  if (reader?.book.id === target.id) { reader.book = target; updateReaderHeader(); }
  await refreshLibrary();
  notice(schedule(target)[0]?.done ? '今天的阅读已完成 🍓' : '阅读进度已记录');
}

async function changeSize(by) {
  if (!reader) return;
  const { book, unit } = reader;
  const size = Math.max(.8, Math.min(1.8, Math.round((book.textScale + by) * 10) / 10));
  if (size === book.textScale) return;
  const updated = await store.updateBook(book.id, current => { current.textScale = size; });
  if (reader?.book.id === updated?.id) { reader.book = updated; await moveReader(unit, null, { resizing: true }); }
}

for (const action of document.querySelectorAll('[data-import]')) action.addEventListener('click', () => input.click());
input.addEventListener('change', () => act(async () => {
  const files = [...input.files];
  input.value = '';
  if (!files.length || importing) return;
  importing = true;
  renderLibrary();
  const results = [];
  try {
    for (const file of files) {
      try {
        const book = await importedBook(file);
        const result = await store.addBook(book, file);
        results.push(file.name + (result.existing ? ' · 已在书架' : ' · 已导入'));
      } catch (error) { results.push(`${file.name} · ${error?.message || '导入失败'}`); }
    }
  } finally {
    importing = false;
    await refreshLibrary();
  }
  if (results.length === 1) notice(results[0]);
  else modalShell('导入结果', elem('div', {}, results.map(text => elem('p', { text }))));
  navigator.storage?.persist?.().catch(() => {});
}));
listen('today-tab', () => { shelfOnly = false; renderLibrary(); });
listen('shelf-tab', () => { shelfOnly = true; renderLibrary(); });
listen('install-guide', showInstall);
listen('reading-backup', showBackup);
listen('close-reader', () => { if (history.state?.flipReader) history.back(); else closeReader(); });
listen('reader-bookmark', () => writeMark('bookmark'));
listen('reader-toc', showContents);
listen('reader-notebook', () => showNotebook(reader.book.id));
listen('reader-note', () => {
  if (reader?.root) {
    const note = createNote('handwritten', lastSelection);
    lastSelection = undefined;
    window.getSelection()?.removeAllRanges();
    editNote(reader.book, note);
  }
});
listen('selection-underline', () => writeMark('underline'));
listen('previous-unit', () => moveReader(reader.unit - 1));
listen('next-unit', () => moveReader(reader.unit + 1));
listen('mark-read', markRead);
listen('smaller-text', () => changeSize(-.1));
listen('larger-text', () => changeSize(.1));
for (const item of $('reader-tools').querySelectorAll('[data-mode]')) {
  item.addEventListener('click', () => setMode(item.dataset.mode));
}
window.addEventListener('popstate', () => {
  if (!history.state?.flipReader && !$('reader').hidden) closeReader();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') act(refreshLibrary);
});
history.replaceState(null, '');
act(refreshLibrary);
if (window.navigator.standalone || matchMedia('(display-mode: standalone)').matches) $('install-guide').hidden = true;
