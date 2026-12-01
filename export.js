import { groupedNotes, noteNames } from './plan.js';
import { drawingImage } from './ink.js';

const font = 'system-ui, "PingFang SC", "Noto Sans CJK SC", sans-serif';

function lineBreaks(context, value, width) {
  const rows = [];
  for (const paragraph of value.replaceAll('\r','').split('\n')) {
    let row = '';
    for (const character of paragraph) {
      if (row && context.measureText(row + character).width > width) {
        rows.push(row);
        row = character;
      } else row += character;
    }
    rows.push(row);
  }
  return rows;
}

export function exportBookNotes(book, notes) {
  if (!notes.length) throw new Error('这本书还没有可以导出的笔记。');
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const canvas = document.createElement('canvas');
  canvas.width = 1190;
  canvas.height = 1684;
  const context = canvas.getContext('2d');
  context.scale(2, 2);
  const width = 595;
  const height = 842;
  const left = 41;
  const right = width - left;
  const maxY = 780;
  let y = 0;
  let page = 0;

  function writePage() {
    if (!page) return;
    if (page > 1) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', .90), 'JPEG', 0, 0, width, height);
  }

  function nextPage() {
    writePage();
    page++;
    context.fillStyle = '#fffaf0';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#955061';
    context.font = `10px ${font}`;
    context.fillText(`翻一页  ·  ${page}`, left, 810);
    y = 46;
  }

  function space(amount) { if (y + amount > maxY) nextPage(); }

  function text(value, size, color = '#392827', weight = 400) {
    const style = `${weight} ${size}px ${font}`;
    context.font = style;
    const rows = lineBreaks(context, value, right - left);
    for (const row of rows) {
      space(size * 1.58);
      context.font = style;
      context.fillStyle = color;
      context.fillText(row, left, y + size);
      y += size * 1.48;
    }
    y += 4;
  }

  nextPage();
  text('阅读笔记', 28, '#332421', 750);
  text(book.title, 19, '#392827', 650);
  y += 8;
  for (const { chapter, notes: section } of groupedNotes(notes)) {
    space(82);
    text(chapter, 17, '#9b344c', 700);
    for (const note of section) {
      space(71);
      const place = book.format === 'pdf' ? `第 ${note.unit} 页` : `位置 ${note.unit}`;
      text(`${noteNames[note.kind]}   ·   ${place}`, 10, '#9b344c', 620);
      if (note.anchor?.quote) text(note.anchor.quote, 13, '#513a42');
      if (note.text) text(note.text, 13);
      const image = drawingImage(note.strokes ?? [], note.aspect);
      if (image) {
        const scale = Math.min(1, (right - left) / image.width, 395 / image.height);
        const imageHeight = image.height * scale;
        space(imageHeight + 12);
        context.drawImage(image, left, y, image.width * scale, imageHeight);
        y += imageHeight + 10;
      }
      if (y < maxY - 8) {
        context.fillStyle = '#ead4ce';
        context.fillRect(left, y, right - left, .7);
      }
      y += 14;
    }
  }
  writePage();
  const name = book.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '／');
  pdf.save(`${name} · 阅读笔记.pdf`);
}
