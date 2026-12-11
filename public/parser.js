const SYSTEM_NAMESPACES = new Set([
  'category', 'portal', 'talk', 'special', 'wikipedia', 'help', 'template',
  'user', 'module', 'draft', 'mediawiki', 'timedtext', 'book', 'project',
  '分类', '分類', '主题', '主題', '讨论', '討論', '特殊', '维基百科', '維基百科',
  '帮助', '幫助', '模板', '用户', '用戶', '模块', '模組', '草稿',
]);

const FILE_NAMESPACES = new Set(['file', 'image', '文件', '图像', '圖像', '檔案', '档案']);

function fixProtoUrl(url) {
  if (!url) return url;
  if (url.startsWith('//')) return `https:${url}`;
  return url;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Derive original-ish file URL from Parsoid `resource="./File:Name.jpg"` (works for Commons + local files). */
function getFileInfo(img, lang) {
  const res = img.getAttribute('resource') || '';
  const m = res.match(/(?:File|Image|文件|图像|圖像|檔案|档案):(.+)$/i);
  if (!m) return null;
  const name = safeDecode(m[1]);
  if (!name) return null;
  const fw = parseInt(img.getAttribute('data-file-width') || '0', 10);
  const width = Math.min(fw || 1600, 1600);
  return {
    src: `https://${lang}.wikipedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=${width}`,
    page: `https://${lang}.wikipedia.org/wiki/File:${encodeURIComponent(name)}`,
  };
}

const NAMED_COLORS = new Set(['red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'brown', 'cyan', 'magenta', 'lime', 'gold', 'teal', 'navy', 'maroon', 'olive', 'aqua', 'fuchsia']);

function parseRgb(v) {
  const s = String(v || '').trim();
  const m = s.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  const hex6 = s.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  if (hex6) return [parseInt(hex6[1], 16), parseInt(hex6[2], 16), parseInt(hex6[3], 16)];
  const hex3 = s.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (hex3) return [parseInt(hex3[1] + hex3[1], 16), parseInt(hex3[2] + hex3[2], 16), parseInt(hex3[3] + hex3[3], 16)];
  return null;
}

function hasSemanticBg(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'transparent' || s === 'inherit' || s === 'initial' || s === 'none') return false;
  if (NAMED_COLORS.has(s)) return true;
  const rgb = parseRgb(s);
  return Boolean(rgb && isChromatic(rgb));
}

function isChromatic(rgb) {
  return Math.max(...rgb) - Math.min(...rgb) >= 28;
}

function getHighResUrl(img) {
  const srcset = img.getAttribute('srcset');
  if (srcset) {
    const parts = srcset.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
    if (parts.length > 0) return fixProtoUrl(parts[parts.length - 1]);
  }
  return fixProtoUrl(img.getAttribute('src') || '');
}

/**
 * Extract readable lines from an element while respecting block elements (div/p/br)
 * so "台北市" + "Taipei City" + "简称：台北、北市" never mash into one line.
 */
function extractBlockLines(el) {
  if (!el) return [];
  const clone = el.cloneNode(true);
  clone.querySelectorAll('style, script, .mw-editsection').forEach((n) => n.remove());
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  clone.querySelectorAll('div, p, li').forEach((blk) => {
    blk.insertAdjacentText('beforebegin', '\n');
    blk.insertAdjacentText('afterend', '\n');
  });
  return clone.textContent
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function cleanCellHtml(td) {
  const clone = td.cloneNode(true);
  clone.querySelectorAll('figure, .mw-kartographer-map, style, script').forEach((el) => el.remove());
  // Keep small inline icons (flags, crests), strip only large standalone images inside key-value cells
  clone.querySelectorAll('img:not(.wiki-inline-icon)').forEach((img) => {
    const w = parseInt(img.getAttribute('width') || '0', 10);
    if (w === 0 || w > 48) img.remove();
  });
  const text = clone.textContent.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return clone.innerHTML.trim();
}

function parseCollapsibleSubtable(subtable, lang) {
  const rows = Array.from(subtable.querySelectorAll(':scope > tbody > tr, :scope > tr'));
  if (rows.length === 0) return null;

  const firstHeaderCell = rows[0].querySelector('th, td');
  const titleLines = extractBlockLines(firstHeaderCell);
  const title = titleLines[0] || (lang === 'zh' ? '详细信息' : 'Details');
  const collapsed =
    subtable.classList.contains('collapsed') || subtable.classList.contains('mw-collapsed');

  const subRows = [];
  for (let i = 1; i < rows.length; i++) {
    const tr = rows[i];
    const th = tr.querySelector(':scope > th');
    const td = tr.querySelector(':scope > td');
    if (th && td) {
      const label = th.textContent.replace(/\s+/g, ' ').trim();
      const html = cleanCellHtml(td);
      if (label && html) subRows.push({ kind: 'field', label, html });
    } else if (th && !td) {
      const groupTitle = th.textContent.replace(/\s+/g, ' ').trim();
      if (groupTitle) subRows.push({ kind: 'subhead', title: groupTitle });
    } else if (td && !th) {
      const html = cleanCellHtml(td);
      if (html) subRows.push({ kind: 'note', html });
    }
  }

  if (subRows.length === 0) return null;
  return { kind: 'collapsible', title, collapsed, rows: subRows };
}

function extractInfobox(table, lang) {
  const tbody = table.querySelector(':scope > tbody') || table;
  const directRows = Array.from(tbody.querySelectorAll(':scope > tr'));

  let headerLines = [];
  const headerEl = table.querySelector(
    ':scope > caption, :scope > tbody > tr:first-child > th.infobox-above, :scope > tbody > tr:first-child > td.infobox-subheader, :scope > tbody > tr:first-child > th[colspan]'
  );
  if (headerEl) {
    headerLines = extractBlockLines(headerEl);
  }
  const title = headerLines[0] || (lang === 'zh' ? '基础信息' : 'Quick Facts');
  const subtitles = headerLines.slice(1, 4);

  const items = [];
  let fieldCount = 0;

  for (let i = 0; i < directRows.length; i++) {
    const tr = directRows[i];
    if (i === 0 && headerEl && tr.contains(headerEl)) continue;

    const nestedCollapsible = tr.querySelector('table.collapsible, table.mw-collapsible, table.infobox-subbox');
    if (nestedCollapsible) {
      const sub = parseCollapsibleSubtable(nestedCollapsible, lang);
      if (sub) {
        items.push(sub);
        fieldCount += 1;
      }
      continue;
    }

    const th = tr.querySelector(':scope > th');
    const td = tr.querySelector(':scope > td');

    if (th && !td) {
      const gText = th.textContent.replace(/\s+/g, ' ').trim();
      if (gText && gText !== title) {
        items.push({ kind: 'group', title: gText });
      }
      continue;
    }

    if (th && td) {
      const label = th.textContent.replace(/\s+/g, ' ').trim();
      const html = cleanCellHtml(td);
      if (label && html) {
        items.push({ kind: 'field', label, html });
        fieldCount += 1;
      }
      continue;
    }

    // Handle pure <td> rows without <th> (subheaders like "直辖市"/"都象征", coordinates, flags/maps)
    if (!th && td) {
      // Skip the very first big montage/photo row if we already render summary hero cover at top of card
      const imgs = Array.from(td.querySelectorAll('img:not(.wiki-inline-icon)'));
      if (imgs.length > 0) {
        // Keep compact secondary visual rows (e.g. coat of arms, flag, locator map), skip huge multi-image montage
        const isMontage = Boolean(td.querySelector('.tmulti, .infobox-image'));
        if (!isMontage && imgs.length <= 2) {
          const tdClone = td.cloneNode(true);
          tdClone.querySelectorAll('style, script').forEach((n) => n.remove());
          items.push({ kind: 'media', html: tdClone.innerHTML.trim() });
        }
        continue;
      }

      const rawText = td.textContent.replace(/\s+/g, ' ').trim();
      if (!rawText || rawText === title) continue;

      if (
        td.classList.contains('infobox-subheader') ||
        td.classList.contains('infobox-header') ||
        (rawText.length <= 14 && !rawText.includes('：') && !rawText.includes(':'))
      ) {
        items.push({ kind: 'group', title: rawText });
      } else {
        const html = cleanCellHtml(td);
        if (html) {
          items.push({ kind: 'full', html });
          fieldCount += 1;
        }
      }
    }
  }

  return { title, subtitles, items, fieldCount };
}

/**
 * Strip hardcoded inline colors & backgrounds that break Dark / Sepia themes,
 * while preserving essential layout properties.
 */
function sanitizeInlineStyles(root) {
  root.querySelectorAll('[style]').forEach((el) => {
    if (el.closest('.mwe-math-element, .mw-highlight')) return;
    // Preserve semantic colours (party colours, legends, medal tables); drop neutral / theme-breaking ones.
    const rawBg = el.closest('.wiki-related, .wiki-notice') ? '' : el.style.backgroundColor;
    const keepBg = hasSemanticBg(rawBg) ? rawBg : '';
    el.style.removeProperty('background');
    el.style.removeProperty('background-color');
    el.style.removeProperty('color');
    el.style.removeProperty('font-family');
    el.style.removeProperty('border-color');
    if (keepBg) {
      el.style.backgroundColor = keepBg;
      el.classList.add('wiki-colored');
    }
    if (el.tagName === 'TABLE' || el.tagName === 'DIV' || el.tagName === 'FIGURE') {
      el.style.removeProperty('width');
      el.style.removeProperty('min-width');
      el.style.removeProperty('float');
      el.style.removeProperty('clear');
    }
    if (!el.getAttribute('style')?.trim()) {
      el.removeAttribute('style');
    }
  });
}

export function cleanWikipediaHtml(rawHtml, lang, summary) {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const body = doc.body;
  const isZh = lang === 'zh';
  const selfTitles = new Set(
    [summary?.titles?.canonical, summary?.title, summary?.titles?.normalized]
      .filter(Boolean)
      .map((t) => t.replace(/ /g, '_'))
  );

  // 0. Pre-extract content we want to keep in a calmer form
  // 0a. Math: if MathML is the only rendering, un-hide it so formulas never vanish
  body.querySelectorAll('.mwe-math-element').forEach((el) => {
    if (!el.querySelector('img')) {
      el.querySelectorAll('[style*="display"]').forEach((n) => n.style.removeProperty('display'));
    }
  });

  // 0b. Geo coordinates -> compact link in masthead
  let geo = null;
  try {
    const geoEl = body.querySelector('#coordinates .geo, #coordinates .geo-dec, .geo-dec');
    const txt = geoEl?.textContent || '';
    const m = txt.match(/(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?[\s,;]+(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?/i);
    if (m) {
      let lat = parseFloat(m[1]);
      let lon = parseFloat(m[3]);
      if (/s/i.test(m[2] || '')) lat = -Math.abs(lat);
      if (/w/i.test(m[4] || '')) lon = -Math.abs(lon);
      if (Number.isFinite(lat) && Number.isFinite(lon)) geo = { lat, lon };
    }
  } catch {
    geo = null;
  }

  // 0c. Maintenance banners (ambox) -> collapsed quality notices instead of silent deletion
  const notices = [];
  body.querySelectorAll('.ambox, .tmbox').forEach((el) => {
    if (!el.isConnected || el.parentElement?.closest('.ambox, .tmbox')) return;
    const txt = (el.querySelector('.mbox-text, .mbox-text-span')?.textContent || el.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (txt && !notices.includes(txt) && notices.length < 6) notices.push(txt.slice(0, 280));
    el.remove();
  });

  // 0d. Navboxes -> collapsed "related" block at the end of the article
  const navboxes = Array.from(body.querySelectorAll('.navbox, .vertical-navbox')).filter(
    (el) => !el.parentElement?.closest('.navbox, .vertical-navbox')
  );
  navboxes.forEach((n) => n.remove());
  body.querySelectorAll('.navbox-styles').forEach((n) => n.remove());
  let relatedBlock = null;
  if (navboxes.length > 0) {
    relatedBlock = doc.createElement('details');
    relatedBlock.className = 'wiki-related';
    const sum = doc.createElement('summary');
    sum.textContent = isZh ? `相关条目导航（${navboxes.length}）` : `Related navigation (${navboxes.length})`;
    relatedBlock.appendChild(sum);
    navboxes.slice(0, 8).forEach((n) => relatedBlock.appendChild(n));
  }

  // 1. Remove noisy / non-reading chrome
  const removeSelectors = [
    'script', 'style', 'link', 'meta',
    '.mw-editsection', '.sistersitebox',
    '.ombox', '.cmbox', '.imbox', '.mbox-small',
    '.noprint:not(.Inline-Template):not(.Template-Fact)', '.mw-empty-elt', '.hatnote .mw-editsection',
    '.nomobile', '.metadata', '#coordinates', '.shortdescription',
    '.authority-control', '.catlinks',
  ];
  body.querySelectorAll(removeSelectors.join(',')).forEach((el) => el.remove());
  body
    .querySelectorAll('[style*="display:none"], [style*="display: none"]')
    .forEach((el) => {
      if (el.closest('.mwe-math-element')) return;
      el.remove();
    });
  if (relatedBlock) body.appendChild(relatedBlock);
  if (notices.length) body.dataset.hasNotices = '1';

  // 2. Handle broken media (typeof="mw:Error mw:File")
  body.querySelectorAll('[typeof*="mw:Error"]').forEach((el) => {
    el.classList.add('wiki-media-error');
  });

  // 3. Fix images, distinguish inline icons vs block figures, collect gallery
  const gallery = [];
  const seenSrc = new Set();

  if (summary?.originalimage?.source) {
    seenSrc.add(summary.originalimage.source);
    gallery.push({
      src: summary.originalimage.source,
      caption: summary.description || summary.title || '',
    });
  }

  body.querySelectorAll('img').forEach((img) => {
    const src = fixProtoUrl(img.getAttribute('src') || '');
    if (!src) return;
    img.setAttribute('src', src);
    img.setAttribute('loading', 'lazy');

    if (img.hasAttribute('srcset')) {
      const fixed = img
        .getAttribute('srcset')
        .split(',')
        .map((part) => {
          const [u, d] = part.trim().split(/\s+/);
          return `${fixProtoUrl(u)}${d ? ' ' + d : ''}`;
        })
        .join(', ');
      img.setAttribute('srcset', fixed);
    }

    // Math / chem fallback images are handled separately by .wiki-math
    if (img.closest('.mwe-math-element, [typeof*="mw:Extension/math"], [typeof*="mw:Extension/chem"]')) {
      return;
    }

    const w = parseInt(img.getAttribute('width') || '0', 10);
    const h = parseInt(img.getAttribute('height') || '0', 10);
    const inInlineFile = Boolean(img.closest('span[typeof*="mw:File"]'));
    const isTinyIcon = (w > 0 && w < 48) || (h > 0 && h < 48) || (inInlineFile && w <= 64);

    if (isTinyIcon) {
      img.classList.add('wiki-inline-icon');
      return;
    }

    // Detect likely transparent diagram/SVG/signature so dark mode adds a gentle light plate
    if (/\.svg(\.png)?(\?|$)/i.test(src) || img.closest('.mw-ext-score, .timeline-wrapper')) {
      img.classList.add('needs-dark-plate');
    }

    const hiRes = getHighResUrl(img);
    const fileInfo = getFileInfo(img, lang);
    const fig = img.closest('figure, .thumb, li.gallerybox');
    const cap =
      fig?.querySelector('figcaption, .thumbcaption, .gallerytext')?.textContent?.trim() ||
      img.getAttribute('alt') ||
      '';
    const bestSrc = fileInfo?.src || hiRes;
    if (bestSrc && !seenSrc.has(bestSrc)) {
      seenSrc.add(bestSrc);
      gallery.push({ src: bestSrc, caption: cap, fallback: hiRes, page: fileInfo?.page || '' });
    }
    img.dataset.lightboxSrc = bestSrc;
    img.dataset.lightboxCaption = cap;
  });

  // 4. Fix audio & video players (TimedMediaHandler)
  body.querySelectorAll('audio, video').forEach((mediaEl) => {
    if (mediaEl.hasAttribute('src')) {
      mediaEl.setAttribute('src', fixProtoUrl(mediaEl.getAttribute('src')));
    }
    const sources = Array.from(mediaEl.querySelectorAll('source'));
    let primarySrc = mediaEl.getAttribute('src') || '';
    const probe = document.createElement(mediaEl.tagName.toLowerCase());
    const canPlay = (type, url) => {
      const t = type || (/\.(ogg|oga|ogv)(\?|$)/i.test(url) ? 'audio/ogg' : /\.webm(\?|$)/i.test(url) ? 'video/webm' : /\.(mp3|m4a|mp4|wav)(\?|$)/i.test(url) ? 'video/mp4' : '');
      if (!t) return false;
      try {
        return probe.canPlayType(t.replace(/;\s*codecs=.*/, '') + (/codecs/.test(t) ? t.slice(t.indexOf(';')) : '')) !== '';
      } catch {
        return /\.(mp3|m4a|mp4|wav)(\?|$)/i.test(url);
      }
    };
    let hasSafariFriendly = primarySrc ? canPlay(mediaEl.getAttribute('type'), primarySrc) : false;

    sources.forEach((s) => {
      const fixed = fixProtoUrl(s.getAttribute('src') || '');
      if (fixed) {
        s.setAttribute('src', fixed);
        if (!primarySrc) primarySrc = fixed;
        if (canPlay(s.getAttribute('type'), fixed)) hasSafariFriendly = true;
      }
    });

    mediaEl.setAttribute('controls', '');
    mediaEl.setAttribute('preload', 'none');
    mediaEl.classList.add('wiki-media-el');

    if (!mediaEl.parentElement?.classList.contains('wiki-media-player')) {
      const wrap = doc.createElement('div');
      wrap.className = 'wiki-media-player';
      mediaEl.replaceWith(wrap);
      wrap.appendChild(mediaEl);

      if (!hasSafariFriendly && primarySrc) {
        const note = doc.createElement('a');
        note.className = 'wiki-media-fallback';
        note.href = primarySrc;
        note.target = '_blank';
        note.rel = 'noopener';
        note.textContent = isZh ? '打开原始媒体文件 ↗' : 'Open media file ↗';
        wrap.appendChild(note);
      }
    }
  });

  // 5. Rewrite internal, interwiki, external, self, and red links
  body.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') || '';
    const rel = a.getAttribute('rel') || '';

    // Self link -> bold plain text
    if (a.classList.contains('mw-selflink')) {
      const strong = doc.createElement('strong');
      strong.className = 'wiki-selflink';
      strong.innerHTML = a.innerHTML;
      a.replaceWith(strong);
      return;
    }

    if (!href) return;

    // Footnote reference link (Parsoid uses "./PageTitle#cite_note-..." or "#cite_note-...")
    const hashIdx = href.indexOf('#');
    const fragment = hashIdx >= 0 ? safeDecode(href.slice(hashIdx + 1)) : '';
    if (
      fragment.startsWith('cite_note-') ||
      fragment.startsWith('endnote_') ||
      (a.closest('sup.reference, sup.mw-ref') && fragment)
    ) {
      a.dataset.refTarget = fragment;
      a.setAttribute('href', `#${fragment}`);
      a.classList.add('wiki-ref-link');
      return;
    }

    // In-page anchors: backlinks (cite_ref-*), self-page section links, bare #frag
    {
      const pathPart = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
      const pathTitle = pathPart.startsWith('./') ? safeDecode(pathPart.slice(2)).replace(/ /g, '_') : '';
      const isSelfPage =
        a.classList.contains('mw-selflink-fragment') ||
        pathPart === '' ||
        (pathTitle && selfTitles.has(pathTitle));
      if (fragment && isSelfPage) {
        a.dataset.scrollTarget = fragment;
        a.setAttribute('href', '#');
        a.classList.add('wiki-anchor-link');
        return;
      }
    }

    if (href.startsWith('#')) return;

    // Redlink (missing article)
    if (a.classList.contains('new') || href.includes('redlink=1')) {
      a.classList.add('new-redlink');
      a.setAttribute('href', '#');
      a.dataset.redlink = '1';
      return;
    }

    // Interwiki link (e.g. Wiktionary, Wikisource, other language)
    if (rel.includes('mw:WikiLink/Interwiki')) {
      a.setAttribute('href', fixProtoUrl(href));
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
      a.classList.add('external-wiki', 'interwiki-link');
      return;
    }

    // Internal Parsoid link: ./Title or /wiki/Title
    if (href.startsWith('./') || href.startsWith('/wiki/')) {
      const rawPath = href.startsWith('./') ? href.slice(2) : href.slice(6);
      const [pagePart, hashPart] = rawPath.split('#');
      const decoded = safeDecode(pagePart || '');
      const colonIdx = decoded.indexOf(':');
      const prefix = colonIdx > 0 ? decoded.slice(0, colonIdx).toLowerCase() : '';

      if (FILE_NAMESPACES.has(prefix)) {
        const innerImg = a.querySelector('img');
        if (innerImg && innerImg.dataset.lightboxSrc) {
          a.setAttribute('href', '#');
          a.dataset.lightboxTrigger = innerImg.dataset.lightboxSrc;
          a.dataset.lightboxCaption = innerImg.dataset.lightboxCaption || '';
        } else {
          a.setAttribute('href', `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(decoded)}`);
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener');
          a.classList.add('external-wiki');
        }
        return;
      }

      if (SYSTEM_NAMESPACES.has(prefix)) {
        a.setAttribute('href', `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(decoded)}`);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener');
        a.classList.add('external-wiki');
        return;
      }

      const section = hashPart ? `?s=${encodeURIComponent(safeDecode(hashPart))}` : '';
      a.setAttribute('href', `#/wiki/${lang}/${encodeURIComponent(decoded)}${section}`);
      a.dataset.wikiTitle = decoded;
      a.dataset.wikiLang = lang;
      if (hashPart) a.dataset.wikiHash = safeDecode(hashPart);
      return;
    }

    if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('//')) {
      a.setAttribute('href', fixProtoUrl(href));
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
    }
  });

  // 6. Math & Chem formulas (mw:Extension/math, mw:Extension/chem)
  body
    .querySelectorAll('.mwe-math-element, [typeof*="mw:Extension/math"], [typeof*="mw:Extension/chem"]')
    .forEach((el) => {
      el.classList.add('wiki-math');
      // Display math wrapped in <dl><dd> -> give horizontal scroll guard
      const dd = el.closest('dd');
      if (dd && dd.children.length === 1) {
        dd.classList.add('wiki-math-display');
      }
    });

  // 7. Syntax-highlighted code blocks (mw:Extension/syntaxhighlight)
  body.querySelectorAll('.mw-highlight, [typeof*="mw:Extension/syntaxhighlight"]').forEach((el) => {
    el.classList.add('wiki-code-block');
  });

  // 8. Interactive maps (mw:Extension/kartographer) -> graceful static/external card
  body.querySelectorAll('.mw-kartographer-map, [typeof*="mw:Extension/kartographer"]').forEach((mapEl) => {
    const lat = mapEl.getAttribute('data-lat') || (geo ? String(geo.lat) : '');
    const lon = mapEl.getAttribute('data-lon') || (geo ? String(geo.lon) : '');
    const zoom = mapEl.getAttribute('data-zoom') || '12';
    if (lat && lon && !mapEl.querySelector('.wiki-map-link')) {
      const link = doc.createElement('a');
      link.className = 'wiki-map-link';
      link.href = `https://www.openstreetmap.org/#map=${encodeURIComponent(zoom)}/${encodeURIComponent(lat)}/${encodeURIComponent(lon)}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = isZh ? `查看交互地图 (${Number(lat).toFixed(3)}, ${Number(lon).toFixed(3)}) ↗` : `Open interactive map ↗`;
      mapEl.appendChild(link);
    }
    if (!mapEl.querySelector('img, .wiki-map-link') && !mapEl.textContent.trim()) {
      mapEl.remove();
      return;
    }
    mapEl.classList.add('wiki-map-card');
  });

  // 9. Image Galleries (ul.gallery / mw:Extension/gallery)
  body.querySelectorAll('ul.gallery, [typeof*="mw:Extension/gallery"]').forEach((gal) => {
    gal.classList.add('wiki-gallery');
    gal.querySelectorAll('li.gallerybox, .thumb, .gallerytext').forEach((n) => {
      n.removeAttribute('style');
    });
  });

  // 10. Extract lead-section top-level Infoboxes (primary infobox + Infobox Chinese, etc.)
  const firstH2 = body.querySelector('h2');
  const infoboxes = [];
  const candidateTables = Array.from(body.querySelectorAll('table.infobox, table.infobox_v2'));

  for (const table of candidateTables) {
    if (table.parentElement?.closest('table')) continue;

    const isBeforeFirstH2 =
      !firstH2 || Boolean(table.compareDocumentPosition(firstH2) & Node.DOCUMENT_POSITION_FOLLOWING);

    const wideColspan = table.querySelector('th[colspan="12"], th[colspan="13"], th[colspan="14"]');
    if (!isBeforeFirstH2 || wideColspan) continue;

    const parsed = extractInfobox(table, lang);
    if (parsed.fieldCount > 0) {
      infoboxes.push(parsed);
    }
    table.remove();
  }

  // 11. Collapse series sidebars (.sidebar) cleanly so they don't float over prose
  body.querySelectorAll('table.sidebar, div.sidebar').forEach((sb) => {
    if (sb.parentElement?.closest('table, details.wiki-sidebar-collapse')) return;
    const title =
      sb.querySelector('.sidebar-title, .sidebar-above, th')?.textContent?.replace(/\s+/g, ' ').trim() ||
      (isZh ? '系列专题导航' : 'Series Navigation');
    const details = doc.createElement('details');
    details.className = 'wiki-sidebar-collapse';
    const sum = doc.createElement('summary');
    sum.textContent = title.slice(0, 60);
    sb.replaceWith(details);
    details.appendChild(sum);
    details.appendChild(sb);
  });

  // 12. Style Wikipedia hatnotes (top disambiguation notes & section cross-references)
  body.querySelectorAll('div.hatnote, div[role="note"].hatnote, .dablink').forEach((el) => {
    el.querySelectorAll('.hatnote-notice-img, .noviewer, img').forEach((icon) => icon.remove());
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    if (!text) {
      el.remove();
      return;
    }

    const isBeforeFirstH2 =
      !firstH2 || Boolean(el.compareDocumentPosition(firstH2) & Node.DOCUMENT_POSITION_FOLLOWING);

    el.classList.add('wiki-hatnote');
    if (isBeforeFirstH2) {
      el.classList.add('is-lead');
    } else {
      el.classList.add('is-section');
    }
  });

  // 13. Sanitize hardcoded inline styles for theme consistency
  sanitizeInlineStyles(body);

  // 14. Wrap remaining top-level tables for horizontal scroll
  body.querySelectorAll('table').forEach((table) => {
    if (table.parentElement?.closest('table')) return;
    if (table.closest('.table-scroll, .wiki-sidebar-collapse')) return;
    const wrap = doc.createElement('div');
    wrap.className = 'table-scroll';
    table.replaceWith(wrap);
    wrap.appendChild(table);
  });

  // 15. Build Table of Contents (h2, h3 & h4)
  const toc = [];
  let headingCounter = 0;
  body.querySelectorAll('h2, h3, h4').forEach((h) => {
    if (h.closest('.wiki-related, .wiki-sidebar-collapse, table')) return;
    const text = h.textContent.trim();
    if (!text) return;
    headingCounter += 1;
    const id = h.getAttribute('id') || `sec-${headingCounter}`;
    h.setAttribute('id', id);
    toc.push({
      id,
      text,
      level: h.tagName === 'H2' ? 2 : h.tagName === 'H3' ? 3 : 4,
    });
  });

  // 16. Estimate reading time
  const plainText = (body.textContent || '').replace(/\s+/g, ' ').trim();
  const cjkCount = (plainText.match(/[\u4e00-\u9fff]/g) || []).length;
  const wordCount = cjkCount > 80 ? cjkCount : plainText.split(/\s+/).length;
  const readMinutes = Math.max(1, Math.round(wordCount / (cjkCount > 80 ? 420 : 240)));

  // 17. Strip Parsoid bookkeeping attributes (data-mw can be >25% of payload)
  body.querySelectorAll('[data-mw], [data-parsoid], [about], [data-mw-group], [data-mw-variant]').forEach((el) => {
    el.removeAttribute('data-mw');
    el.removeAttribute('data-parsoid');
    el.removeAttribute('data-mw-variant');
    el.removeAttribute('about');
  });
  body.querySelectorAll('[id^="mw"]').forEach((el) => {
    if (/^mw[A-Za-z0-9_-]{2,4}$/.test(el.id)) el.removeAttribute('id');
  });

  return {
    html: body.innerHTML,
    infoboxes,
    toc,
    gallery,
    readMinutes,
    notices,
    geo,
  };
}
