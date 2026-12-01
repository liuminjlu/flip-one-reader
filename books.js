const base = new URL('./vendor/', import.meta.url);
const bookOrigin = 'https://publication.invalid';
const htmlKinds = new Set(['application/xhtml+xml', 'text/html', 'image/svg+xml']);
const mediaTypes = {
  '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif',
};

const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const children = (node, name) => Array.from(node?.children ?? []).filter(child => child.localName.toLowerCase() === name);
const textOf = (node, name) => elements(node, name)[0]?.textContent.trim() ?? '';

function parseXML(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('这本 EPUB 的目录或清单无法读取。');
  return doc;
}

function relative(href, resource = '') {
  if (!href) return null;
  try {
    const url = new URL(href, bookOrigin + '/' + resource.split('/').map(encodeURIComponent).join('/'));
    if (url.origin !== bookOrigin || url.search) return null;
    return { path: decodeURIComponent(url.pathname.slice(1)), fragment: decodeURIComponent(url.hash.slice(1)) };
  } catch {
    return null;
  }
}

function parseNodes(raw, resource) {
  const template = document.createElement('template');
  template.innerHTML = raw;
  const sanitized = window.DOMPurify.sanitize(template.content, {
    RETURN_DOM_FRAGMENT: true, ALLOW_DATA_ATTR: false,
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: ['style','link','form','input','button','audio','video','source','iframe','object','embed','details'],
    FORBID_ATTR: ['style','srcset','background','target','download','autofocus','contenteditable','class','is','form','slot','name','action','poster'],
  });
  for (const item of sanitized.querySelectorAll('[id]')) {
    item.dataset.bookAnchor = item.id;
    item.removeAttribute('id');
  }
  for (const item of sanitized.querySelectorAll('[src], [href], [xlink\\:href]')) {
    const url = item.getAttribute('src') ?? item.getAttribute('href') ?? item.getAttribute('xlink:href');
    const found = relative(url, resource);
    for (const attribute of ['src', 'href', 'xlink:href']) item.removeAttribute(attribute);
    const kind = item.localName.toLowerCase();
    if (kind === 'img' || kind === 'image') {
      if (found) item.dataset.bookImage = found.path;
      else if (kind === 'img' && /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(url ?? '')) {
        item.setAttribute('src', url);
      }
    } else if (kind === 'a' && found) {
      item.dataset.bookLink = JSON.stringify(found);
      item.setAttribute('href', '#');
    }
  }
  return sanitized;
}

function flatten(element) {
  const parts = [];
  for (const node of [...element.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent.trim()) continue;
      const p = document.createElement('p');
      p.append(node);
      parts.push(p);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      if (/^(section|article|main|div|body|html)$/i.test(node.localName) && node.children.length > 1 &&
          Array.from(node.children).some(child => /^(section|article|main|div|p|h[1-6])$/i.test(child.localName))) {
        if (node.dataset.bookAnchor) {
          const marker = document.createElement('span');
          marker.dataset.bookAnchor = node.dataset.bookAnchor;
          parts.push(marker);
        }
        parts.push(...flatten(node));
      } else {
        parts.push(node);
      }
    }
  }
  return parts;
}

function anchors(element) {
  return [element.dataset.bookAnchor, ...Array.from(element.querySelectorAll('[data-book-anchor]'), item => item.dataset.bookAnchor)].filter(Boolean);
}

function bodySource(source) {
  const match = source.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  return match?.[1] ?? source;
}

function htmlOutline(document, resource) {
  const navs = Array.from(document.querySelectorAll('nav'));
  const nav = navs.find(item => (item.getAttribute('epub:type') ?? item.getAttribute('role') ?? '').includes('toc')) ?? navs[0];
  const list = nav?.querySelector('ol');
  function walk(parent, trail) {
    return children(parent, 'li').flatMap(item => {
      const label = children(item, 'a')[0] ?? children(item, 'span')[0];
      const title = label?.textContent.trim();
      const path = title ? [...trail, title] : trail;
      const target = relative(label?.getAttribute('href'), resource);
      const own = target && title ? [{ target, title, path: path.join(' / '), depth: trail.length }] : [];
      return own.concat(walk(children(item, 'ol')[0], path));
    });
  }
  return walk(list, []);
}

function ncxOutline(document, resource) {
  function walk(parent, trail) {
    return children(parent, 'navpoint').flatMap(item => {
      const title = children(item, 'navlabel')[0]?.textContent.trim();
      const path = title ? [...trail, title] : trail;
      const target = relative(children(item, 'content')[0]?.getAttribute('src'), resource);
      const own = target && title ? [{ target, title, path: path.join(' / '), depth: trail.length }] : [];
      return own.concat(walk(item, path));
    });
  }
  return walk(elements(document, 'navMap')[0], []);
}

async function openEPUB(bytes, fallback) {
  let zip;
  try {
    zip = await window.JSZip.loadAsync(bytes);
  } catch {
    throw new Error('无法解压 EPUB。请选择完整的 EPUB 文件。');
  }
  const string = async path => {
    const file = zip.file(path);
    if (!file) throw new Error('EPUB 缺少必要的正文或目录文件。');
    return file.async('string');
  };
  const container = parseXML(await string('META-INF/container.xml'));
  const opfPath = elements(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!opfPath) throw new Error('EPUB 缺少图书清单。');
  const opf = parseXML(await string(opfPath));
  const manifest = new Map(elements(opf, 'item').map(item => [
    item.getAttribute('id'),
    { path: relative(item.getAttribute('href'), opfPath)?.path, type: item.getAttribute('media-type'),
      properties: (item.getAttribute('properties') ?? '').split(/\s+/) }
  ]));
  const spine = elements(opf, 'itemref').filter(item => item.getAttribute('linear') !== 'no').map(item =>
    manifest.get(item.getAttribute('idref'))
  ).filter(item => item?.path && htmlKinds.has(item.type));
  if (!spine.length) throw new Error('这本 EPUB 没有可读正文。');
  const nav = [...manifest.values()].find(item => item.properties.includes('nav'));
  const ncx = manifest.get(elements(opf, 'spine')[0]?.getAttribute('toc')) ??
    [...manifest.values()].find(item => item.type === 'application/x-dtbncx+xml');
  let toc = [];
  if (nav?.path && zip.file(nav.path)) {
    toc = htmlOutline(new DOMParser().parseFromString(await string(nav.path), 'text/html'), nav.path);
  }
  if (!toc.length && ncx?.path && zip.file(ncx.path)) toc = ncxOutline(parseXML(await string(ncx.path)), ncx.path);
  const isChapter = new Set(toc.map(item => `${item.target.path}#${item.target.fragment}`));
  const units = [];
  const locations = new Map();
  for (const item of spine) {
    const contents = parseNodes(bodySource(await string(item.path)), item.path);
    const blocks = flatten(contents);
    let group = [];
    let size = 0;
    const initial = units.length + 1;
    if (!locations.has(item.path)) locations.set(item.path, initial);
    const commit = () => {
      if (!group.length) return;
      const unit = units.length + 1;
      for (const block of group) {
        for (const id of anchors(block)) locations.set(`${item.path}#${id}`, unit);
      }
      units.push({ resource: item.path, html: group.map(block => block.outerHTML).join('') });
      group = [];
      size = 0;
    };
    for (const block of blocks) {
      const count = block.textContent.trim().length + (block.querySelector('img,svg') || /^(img|svg)$/i.test(block.localName) ? 240 : 0);
      const startsChapter = anchors(block).some(id => isChapter.has(`${item.path}#${id}`));
      if (group.length && size > 0 && (startsChapter || size + count > 1350)) commit();
      group.push(block);
      size += count;
    }
    commit();
  }
  if (!units.length) throw new Error('这本 EPUB 没有可读正文。');
  const outline = toc.flatMap(item => {
    const { path, fragment } = item.target;
    const unit = (fragment && locations.get(`${path}#${fragment}`)) || locations.get(path);
    return unit ? [{ unit, fragment, title: item.title, path: item.path, depth: item.depth }] : [];
  }).sort((a, b) => a.unit - b.unit);
  if (!outline.length) {
    const resources = [...new Set(units.map(unit => unit.resource))];
    resources.forEach((path, index) => {
      const unit = locations.get(path);
      const template = document.createElement('template');
      template.innerHTML = units[unit - 1].html;
      const title = template.content.querySelector('h1,h2,h3')?.textContent.trim() || `第 ${index + 1} 节`;
      outline.push({ unit, title, path: title, depth: 0 });
    });
  }
  const chapterLabels = units.map((_, index) => outline.findLast(item => item.unit <= index + 1)?.path ?? '正文');
  const objectURLs = new Set();
  let generation = 0;

  function discardImages() {
    generation++;
    for (const url of objectURLs) URL.revokeObjectURL(url);
    objectURLs.clear();
  }

  return {
    metadata: { title: textOf(opf, 'title') || fallback, author: textOf(opf, 'creator'), units: units.length, outline, chapterLabels },
    async render(unit, content, textScale) {
      discardImages();
      const current = generation;
      const article = document.createElement('article');
      article.className = 'epub-page';
      article.style.setProperty('--text-size', `${1.18 * textScale}rem`);
      article.innerHTML = units[unit - 1].html;
      const resources = Array.from(article.querySelectorAll('[data-book-image]'));
      await Promise.all(resources.map(async image => {
        const path = image.dataset.bookImage;
        const media = mediaTypes[path.slice(path.lastIndexOf('.')).toLowerCase()];
        const file = media && zip.file(path);
        if (!file) return;
        const data = await file.async('uint8array');
        if (current !== generation) return;
        const url = URL.createObjectURL(new Blob([data], { type: media }));
        objectURLs.add(url);
        if (image.localName === 'image') image.setAttribute('href', url);
        else image.setAttribute('src', url);
      }));
      if (current === generation) content.replaceChildren(article);
      return article;
    },
    link(href) {
      const { path, fragment } = JSON.parse(href);
      const unit = (fragment && locations.get(`${path}#${fragment}`)) || locations.get(path);
      return unit ? { unit, fragment } : null;
    },
    dispose: discardImages,
  };
}

let pdfjs;
async function openPDF(bytes, fallback) {
  if (!pdfjs) {
    pdfjs = await import(new URL('pdf.mjs', base).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', base).href;
  }
  const task = pdfjs.getDocument({
    data: bytes, cMapUrl: new URL('cmaps/', base).href, cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', base).href,
    wasmUrl: new URL('wasm/', base).href, isEvalSupported: false, useSystemFonts: true,
  });
  let pdf;
  try { pdf = await task.promise; }
  catch (error) {
    await task.destroy().catch(() => {});
    if (error.name === 'PasswordException') throw new Error('这份 PDF 需要密码，无法导入。');
    throw new Error('无法读取 PDF，请检查文件是否完整。');
  }
  const outline = [];
  async function readOutline(list, trail = []) {
    for (const item of list ?? []) {
      const title = item.title?.trim() || '未命名章节';
      const path = [...trail, title];
      const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest).catch(() => null) : item.dest;
      if (Array.isArray(dest) && dest[0] != null) {
        const index = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]).catch(() => -1);
        if (index >= 0 && index < pdf.numPages) outline.push({ unit: index + 1, title, path: path.join(' / '), depth: trail.length });
      }
      await readOutline(item.items, path);
    }
  }
  await readOutline(await pdf.getOutline().catch(() => []));
  outline.sort((a, b) => a.unit - b.unit);
  const meta = await pdf.getMetadata().catch(() => null);
  let renderTask;
  let textLayer;
  let generation = 0;
  function cancel() {
    generation++;
    renderTask?.cancel();
    textLayer?.cancel();
  }

  return {
    metadata: { title: meta?.info?.Title?.trim() || fallback, author: meta?.info?.Author?.trim() || '', units: pdf.numPages, outline },
    async render(unit, content, _textScale, width) {
      cancel();
      const current = generation;
      const page = await pdf.getPage(unit);
      if (current !== generation) return null;
      const unscaled = page.getViewport({ scale: 1 });
      const scale = width / unscaled.width;
      const viewport = page.getViewport({ scale });
      const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(10000000 / (viewport.width * viewport.height)));
      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-page';
      wrapper.style.setProperty('--scale-factor', scale);
      wrapper.style.setProperty('--total-scale-factor', scale * page.userUnit);
      wrapper.style.width = `${viewport.width}px`;
      wrapper.style.height = `${viewport.height}px`;
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const layer = document.createElement('div');
      layer.className = 'textLayer';
      wrapper.append(canvas, layer);
      content.replaceChildren(wrapper);
      renderTask = page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
      await Promise.all([renderTask.promise, textLayer.render()]);
      return current === generation ? layer : null;
    },
    dispose() { cancel(); return task.destroy(); },
  };
}

export function openBook(format, bytes, fallback) {
  return format === 'pdf' ? openPDF(bytes, fallback) : openEPUB(bytes, fallback);
}

export async function importedBook(file) {
  const format = file.name.split('.').pop()?.toLowerCase();
  if (!['pdf', 'epub'].includes(format)) throw new Error('请选择 PDF 或 EPUB。MOBI 可以先在 Mac 转成 EPUB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const id = [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
  const engine = await openBook(format, bytes, file.name.replace(/\.[^.]+$/, ''));
  try {
    return { ...engine.metadata, id, format, created: Date.now(), completed: 0, resume: 1, textScale: 1, goal: null };
  } finally {
    await engine.dispose();
  }
}
