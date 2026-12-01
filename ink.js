const bounded = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));

export function penPoint(event, bounds) {
  return {
    x: bounded((event.clientX - bounds.left) / bounds.width),
    y: bounded((event.clientY - bounds.top) / bounds.height),
    p: event.pointerType === 'pen' ? event.pressure || .5 : .5,
  };
}

export function inkCanvas(canvas, width, height) {
  const ratio = Math.max(.3, Math.min(devicePixelRatio || 1, 2, Math.sqrt(6500000 / Math.max(1, width * height))));
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return context;
}

export function paintStrokes(context, strokes, width, height, color = '#743f4b', lineWidth = 2.4) {
  context.save();
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    if (!stroke.length) continue;
    const first = stroke[0];
    context.beginPath();
    context.arc(first.x * width, first.y * height, lineWidth * (.52 + first.p * .38) / 2, 0, Math.PI * 2);
    context.fill();
    for (let index = 1; index < stroke.length; index++) {
      const from = stroke[index - 1];
      const to = stroke[index];
      context.lineWidth = lineWidth * (.62 + (from.p + to.p) * .62);
      context.beginPath();
      context.moveTo(from.x * width, from.y * height);
      context.lineTo(to.x * width, to.y * height);
      context.stroke();
    }
  }
  context.restore();
}

export function selectionAnchor(root, range, bounds, format) {
  if (!range || range.collapsed || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  if (!range.toString().trim()) return null;
  const leading = document.createRange();
  leading.selectNodeContents(root);
  leading.setEnd(range.startContainer, range.startOffset);
  const start = leading.toString().length;
  const quote = range.toString();
  const anchor = { start, end: start + quote.length, quote: quote.trim() };
  if (format === 'pdf') anchor.rects = normalizedRects(range, bounds);
  return anchor;
}

function normalizedRects(range, bounds) {
  return Array.from(range.getClientRects())
    .filter(rect => rect.width > 1 && rect.height > 1)
    .map(rect => ({
      x: (rect.left - bounds.left) / bounds.width, y: (rect.top - bounds.top) / bounds.height,
      w: rect.width / bounds.width, h: rect.height / bounds.height,
    }));
}

export function rectsForAnchor(root, anchor, bounds) {
  if (!anchor || !root) return [];
  if (anchor.rects?.length) return anchor.rects;
  const range = rangeForOffsets(root, anchor.start, anchor.end);
  return range ? normalizedRects(range, bounds) : [];
}

function rangeForOffsets(root, start, end) {
  const tree = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let startNode;
  let startOffset;
  let index = 0;
  while (tree.nextNode()) {
    const node = tree.currentNode;
    const after = index + node.length;
    if (!startNode && start < after) {
      startNode = node;
      startOffset = start - index;
    }
    if (startNode && end <= after) {
      const range = document.createRange();
      range.setStart(startNode, startOffset);
      range.setEnd(node, end - index);
      return range;
    }
    index = after;
  }
  return null;
}

function caretAtPoint(root, x, y) {
  const position = document.caretPositionFromPoint?.(x, y);
  const proposed = position
    ? [position.offsetNode, position.offset]
    : (() => {
        const range = document.caretRangeFromPoint?.(x, y);
        return range && [range.startContainer, range.startOffset];
      })();
  if (!proposed) return null;
  const [node, offset] = proposed;
  if (node?.nodeType !== Node.TEXT_NODE || !root.contains(node) || !node.textContent.trim()) return null;
  const probe = document.createRange();
  probe.setStart(node, Math.max(0, Math.min(node.length - 1, offset)));
  probe.setEnd(node, probe.startOffset + 1);
  const rect = probe.getBoundingClientRect();
  if (!rect.height || y < rect.top - 3 || y > rect.bottom + 3 || x < rect.left - 16 || x > rect.right + 16) return null;
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  return range;
}

export function anchorFromPen(root, from, to, bounds, format) {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 9) return null;
  for (const rise of [4, 9, 15, 0, -5]) {
    let start = caretAtPoint(root, from.x, from.y - rise);
    let end = caretAtPoint(root, to.x, to.y - rise);
    if (!start || !end) continue;
    if (start.compareBoundaryPoints(Range.START_TO_START, end) > 0) [start, end] = [end, start];
    const range = document.createRange();
    range.setStart(start.startContainer, start.startOffset);
    range.setEnd(end.startContainer, end.startOffset);
    const anchor = selectionAnchor(root, range, bounds, format);
    if (anchor && anchor.quote.length <= 2500) return anchor;
  }
  return null;
}

export function paintUnderlines(context, rects, width, height) {
  context.save();
  context.strokeStyle = '#b44964';
  context.lineWidth = 2.1;
  context.lineCap = 'round';
  for (const rect of rects) {
    const y = height * (rect.y + rect.h * .96);
    context.beginPath();
    context.moveTo(width * rect.x, y);
    context.lineTo(width * (rect.x + rect.w), y);
    context.stroke();
  }
  context.restore();
}

export function drawingImage(strokes, aspect = 2) {
  const source = { width: 720, height: Math.min(1500, Math.round(720 / Math.max(.45, aspect))) };
  const points = strokes.flat();
  if (!points.length) return null;
  const limits = points.reduce((bounds, point) => ({
    x: Math.min(bounds.x, point.x * source.width), y: Math.min(bounds.y, point.y * source.height),
    right: Math.max(bounds.right, point.x * source.width), bottom: Math.max(bounds.bottom, point.y * source.height),
  }), { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(limits.right - limits.x) + 28;
  canvas.height = Math.ceil(limits.bottom - limits.y) + 28;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fffdf6';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.translate(14 - limits.x, 14 - limits.y);
  paintStrokes(context, strokes, source.width, source.height, '#533945', 3);
  return canvas;
}

export function notePad(canvas, initial = []) {
  const strokes = [...initial];
  let current;
  let pointer;
  const repaint = () => {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const context = inkCanvas(canvas, box.width, box.height);
    paintStrokes(context, current ? [...strokes, current] : strokes, box.width, box.height);
  };
  const size = new ResizeObserver(repaint);
  size.observe(canvas);
  canvas.addEventListener('pointerdown', event => {
    if (pointer != null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    current = [penPoint(event, canvas.getBoundingClientRect())];
    repaint();
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer !== event.pointerId) return;
    const elements = event.getCoalescedEvents?.() ?? [];
    current.push(...(elements.length ? elements : [event]).map(it => penPoint(it, canvas.getBoundingClientRect())));
    repaint();
  });
  const end = (event, save) => {
    if (pointer !== event.pointerId) return;
    if (save) strokes.push(current);
    pointer = undefined;
    current = undefined;
    repaint();
  };
  canvas.addEventListener('pointerup', event => end(event, true));
  canvas.addEventListener('pointercancel', event => end(event, false));
  return {
    strokes, clear() { strokes.splice(0); repaint(); },
    undo() { strokes.pop(); repaint(); },
    aspect() { const box = canvas.getBoundingClientRect(); return box.width / Math.max(1, box.height); },
    dispose() { size.disconnect(); },
  };
}
