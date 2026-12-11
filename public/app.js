import {
  loadLocalIndex,
  loadFeeds,
  getArticle,
  getSummary,
  getLocalMatchesSync,
  getCachedSearchSync,
  searchTitles,
  searchPages,
  getRandomSummary,
} from './api.js';
import { cleanWikipediaHtml } from './parser.js';

const state = {
  lang: localStorage.getItem('folio_lang') || 'zh',
  theme: localStorage.getItem('folio_theme') || 'light',
  font: localStorage.getItem('folio_font') || 'md',
  weight: Number(localStorage.getItem('folio_weight') || 400),
  gallery: [],
  galleryIndex: 0,
  tocObserver: null,
};

const $app = document.getElementById('app');
const $searchInput = document.getElementById('globalSearchInput');
const $searchDropdown = document.getElementById('searchDropdown');
const $hoverCard = document.getElementById('hoverCard');
const $refPopover = document.getElementById('refPopover');
const $lightbox = document.getElementById('lightbox');
const $lightboxImg = document.getElementById('lightboxImg');
const $lightboxCaption = document.getElementById('lightboxCaption');
const $toast = document.getElementById('toast');
const $progress = document.getElementById('readingProgress');
const $weightSlider = document.getElementById('weightSlider');
const $weightValueLabel = document.getElementById('weightValueLabel');

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let toastTimer = null;
function showToast(msg) {
  $toast.textContent = msg;
  $toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.add('hidden'), 2600);
}

/* ===== Theme, Font Size & Noto Serif Weight Preferences ===== */
function applyPreferences() {
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.dataset.font = state.font;
  document.documentElement.style.setProperty('--reader-font-weight', String(state.weight));

  if ($weightSlider) $weightSlider.value = String(state.weight);
  if ($weightValueLabel) $weightValueLabel.textContent = String(state.weight);

  document.querySelectorAll('.theme-pill').forEach((b) =>
    b.classList.toggle('active', b.dataset.theme === state.theme)
  );
  document.querySelectorAll('.font-pill').forEach((b) =>
    b.classList.toggle('active', b.dataset.font === state.font)
  );
  document.querySelectorAll('.weight-pill').forEach((b) =>
    b.classList.toggle('active', Number(b.dataset.weight) === state.weight)
  );
  document.querySelectorAll('.lang-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.lang === state.lang)
  );
  $searchInput.placeholder =
    state.lang === 'zh' ? '搜索中文维基词条… (按 / 聚焦)' : 'Search English Wikipedia… (press /)';
}

/* ===== Routing ===== */
function navigate(hash) {
  window.location.hash = hash;
}

function parseRoute() {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  if (hash.startsWith('/wiki/')) {
    const rest = hash.slice(6);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      const lang = rest.slice(0, slashIdx);
      const title = decodeURIComponent(rest.slice(slashIdx + 1));
      return { view: 'article', lang, title };
    }
  }
  if (hash.startsWith('/search/')) {
    const rest = hash.slice(8);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      const lang = rest.slice(0, slashIdx);
      const query = decodeURIComponent(rest.slice(slashIdx + 1));
      return { view: 'search', lang, query };
    }
  }
  return { view: 'home' };
}

async function renderRoute() {
  hideHoverCard(true);
  hideRefPopover(true);
  if (state.tocObserver) {
    state.tocObserver.disconnect();
    state.tocObserver = null;
  }
  $progress.style.width = '0%';

  const route = parseRoute();
  if (route.view === 'article') {
    if (route.lang && route.lang !== state.lang) {
      state.lang = route.lang;
      localStorage.setItem('folio_lang', state.lang);
      applyPreferences();
    }
    await renderArticleView(route.lang, route.title);
  } else if (route.view === 'search') {
    await renderSearchView(route.lang, route.query);
  } else {
    await renderHomeView();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

/* ===== Home View ===== */
async function renderHomeView() {
  $app.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>正在加载发现页…</p></div>`;
  try {
    const [indexData, feedsData] = await Promise.all([loadLocalIndex(), loadFeeds()]);
    const lang = state.lang;
    const isZh = lang === 'zh';
    const feed = feedsData[lang];
    const onThisDay = feedsData[lang === 'zh' ? 'zhOnThisDay' : 'enOnThisDay'];
    const curated = indexData.articles.filter((a) => a.lang === lang);

    const tfa = feed?.tfa || null;
    const potd = feed?.image || null;
    const mostread = (feed?.mostread?.articles || []).slice(0, 6);
    const events = (onThisDay?.selected || []).slice(0, 6);

    const curatedHtml = curated
      .map((item) => {
        const badge =
          item.type === 'disambiguation'
            ? isZh ? '消歧义页' : 'Disambiguation'
            : isZh ? '真实快照' : 'Snapshot';
        return `
          <a class="curated-card" href="#/wiki/${item.lang}/${encodeURIComponent(item.canonical)}">
            <div class="curated-cover">
              ${
                item.thumbnail
                  ? `<img src="${escapeHtml(item.thumbnail)}" alt="${escapeHtml(item.title)}" loading="lazy" />`
                  : `<div class="curated-cover-fallback">${escapeHtml(item.title.slice(0, 1))}</div>`
              }
              <span class="curated-badge">${badge}</span>
            </div>
            <div class="curated-body">
              <div class="curated-title">${escapeHtml(item.title)}</div>
              <div class="curated-desc">${escapeHtml(item.description || item.extract)}</div>
            </div>
          </a>
        `;
      })
      .join('');

    const tfaHtml = tfa
      ? `
        <article class="feature-card" data-open-wiki="${escapeHtml(tfa.titles?.canonical || tfa.title)}">
          ${
            tfa.thumbnail?.source
              ? `<div class="feature-card-img"><img src="${escapeHtml(tfa.originalimage?.source || tfa.thumbnail.source)}" alt="${escapeHtml(tfa.title)}" /></div>`
              : ''
          }
          <div class="feature-card-body">
            <div class="eyebrow">${isZh ? '今日精选条目' : 'Featured Article'}</div>
            <h3>${escapeHtml(tfa.titles?.normalized || tfa.title)}</h3>
            <p>${escapeHtml(tfa.extract || '')}</p>
          </div>
        </article>
      `
      : potd
      ? `
        <article class="feature-card" id="potdCard">
          <div class="feature-card-img"><img src="${escapeHtml(potd.image?.source || potd.thumbnail?.source || '')}" alt="Picture of the day" /></div>
          <div class="feature-card-body">
            <div class="eyebrow">${isZh ? '每日一图' : 'Picture of the Day'}</div>
            <h3>${escapeHtml(potd.title?.replace(/^File:/, '') || (isZh ? '维基共享资源精选' : 'Wikimedia Commons'))}</h3>
            <p>${escapeHtml(potd.description?.text || '')}</p>
          </div>
        </article>
      `
      : '';

    const mostreadHtml = mostread.length
      ? `
        <div class="panel-card">
          <div class="eyebrow">${isZh ? '热门阅读榜单' : 'Most Read Today'}</div>
          <ol class="rank-list">
            ${mostread
              .map(
                (m, i) => `
              <li class="rank-item" data-open-wiki="${escapeHtml(m.titles?.canonical || m.title)}">
                <span class="rank-num">${i + 1}</span>
                <div>
                  <div class="rank-title">${escapeHtml(m.titles?.normalized || m.title)}</div>
                  <div class="rank-sub">${escapeHtml(m.description || m.extract || '')}</div>
                </div>
              </li>
            `
              )
              .join('')}
          </ol>
        </div>
      `
      : '';

    const eventsHtml = events.length
      ? `
        <div class="section-header">
          <h2>${isZh ? '历史上的今天' : 'On This Day'}</h2>
          <span class="section-meta">${escapeHtml(feedsData.date)}</span>
        </div>
        <div class="timeline-list">
          ${events
            .map(
              (ev) => `
            <div class="timeline-item">
              <div class="timeline-year">${escapeHtml(String(ev.year))}</div>
              <p class="timeline-text">${escapeHtml(ev.text)}</p>
              <div class="timeline-chips">
                ${(ev.pages || [])
                  .slice(0, 3)
                  .map(
                    (p) =>
                      `<a class="chip" href="#/wiki/${lang}/${encodeURIComponent(p.titles?.canonical || p.title)}">${escapeHtml(p.titles?.normalized || p.title)}</a>`
                  )
                  .join('')}
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `
      : '';

    $app.innerHTML = `
      <div class="home-container">
        <section class="home-hero">
          <h1>${isZh ? '轻盈地阅读人类知识。' : 'Read Wikipedia, lightly.'}</h1>
          <p>${
            isZh
              ? '直连 Wikipedia 开放接口的极简前端阅读器原型。点击任意精选词条或上方搜索栏即可开始。'
              : 'A lightweight, editorial Wikipedia reader prototype powered by real Wikimedia REST APIs.'
          }</p>
        </section>

        <div class="section-header">
          <h2>${isZh ? '精选真实词条（零延迟快照）' : 'Curated Real Articles (Instant Snapshot)'}</h2>
          <span class="section-meta">${isZh ? '含人物、艺术、航天、消歧义页形态' : 'Biography · Design · Space · Disambiguation'}</span>
        </div>
        <section class="curated-grid">${curatedHtml}</section>

        ${
          tfaHtml || mostreadHtml
            ? `
          <div class="section-header">
            <h2>${isZh ? '每日发现' : 'Daily Discovery'}</h2>
            <span class="section-meta">Wikipedia Feed · ${escapeHtml(feedsData.date)}</span>
          </div>
          <section class="discover-grid">
            ${tfaHtml}
            ${mostreadHtml}
          </section>
        `
            : ''
        }

        ${eventsHtml}
      </div>
    `;

    $app.querySelectorAll('[data-open-wiki]').forEach((el) => {
      el.addEventListener('click', () => {
        const title = el.dataset.openWiki;
        navigate(`#/wiki/${lang}/${encodeURIComponent(title)}`);
      });
    });

    const potdCard = document.getElementById('potdCard');
    if (potdCard && potd) {
      potdCard.addEventListener('click', () => {
        openLightbox(
          [{ src: potd.image?.source || potd.thumbnail?.source, caption: potd.description?.text || '' }],
          0
        );
      });
    }
  } catch (err) {
    $app.innerHTML = `<div class="loading-shell"><p>加载失败：${escapeHtml(err.message)}</p></div>`;
  }
}

/* ===== Article Reader View ===== */
async function renderArticleView(lang, title) {
  $app.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>正在获取「${escapeHtml(title)}」…</p></div>`;

  try {
    const data = await getArticle(lang, title);
    const { summary, html, source } = data;
    const cleaned = cleanWikipediaHtml(html, lang, summary);
    const isZh = lang === 'zh';
    const isDisambig = summary.type === 'disambiguation';
    const displayTitle = summary.titles?.normalized || summary.title || title;
    const wikiUrl =
      summary.content_urls?.desktop?.page ||
      `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`;

    state.gallery = cleaned.gallery;
    recordRecentArticle({
      lang,
      key: summary.titles?.canonical || title,
      title: displayTitle,
      description: summary.description || '',
      thumbnail: summary.thumbnail?.source || null,
    });

    const tocHtml = cleaned.toc.length
      ? `
        <aside class="toc-aside" aria-label="目录">
          <div class="toc-heading">${isZh ? '目录' : 'Contents'}</div>
          <ul class="toc-list">
            ${cleaned.toc
              .map(
                (item) => `
              <li>
                <a class="toc-link level-${item.level}" href="#${escapeHtml(item.id)}" data-toc-id="${escapeHtml(item.id)}">
                  ${escapeHtml(item.text)}
                </a>
              </li>
            `
              )
              .join('')}
          </ul>
        </aside>
      `
      : '<div></div>';

    const heroImgUrl = summary.thumbnail?.source || summary.originalimage?.source;
    const infoboxes = cleaned.infoboxes || [];
    const showRightAside = infoboxes.length > 0 || (heroImgUrl && !isDisambig);

    function renderInfoboxItems(items) {
      return items
        .map((item) => {
          if (item.kind === 'group') {
            return `<div class="infobox-group-header">${escapeHtml(item.title)}</div>`;
          }
          if (item.kind === 'full') {
            return `<div class="infobox-full-row">${item.html}</div>`;
          }
          if (item.kind === 'media') {
            return `<div class="infobox-media-row">${item.html}</div>`;
          }
          if (item.kind === 'collapsible') {
            return `
              <details class="infobox-sub-collapse" ${item.collapsed ? '' : 'open'}>
                <summary class="infobox-sub-summary">
                  <span>${escapeHtml(item.title)}</span>
                  <span class="infobox-sub-toggle"></span>
                </summary>
                <div class="infobox-sub-body">
                  ${item.rows
                    .map((r) => {
                      if (r.kind === 'subhead') {
                        return `<div class="infobox-subhead">${escapeHtml(r.title)}</div>`;
                      }
                      if (r.kind === 'note') {
                        return `<div class="infobox-subnote">${r.html}</div>`;
                      }
                      return `
                        <div class="infobox-row is-sub">
                          <dt class="infobox-label">${escapeHtml(r.label)}</dt>
                          <dd class="infobox-value">${r.html}</dd>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              </details>
            `;
          }
          return `
            <div class="infobox-row">
              <dt class="infobox-label">${escapeHtml(item.label)}</dt>
              <dd class="infobox-value">${item.html}</dd>
            </div>
          `;
        })
        .join('');
    }

    let infoboxAsideHtml = '';
    if (showRightAside) {
      const cardsHtml =
        infoboxes.length > 0
          ? infoboxes
              .map(
                (box, idx) => `
              <div class="infobox-panel">
                ${
                  idx === 0 && heroImgUrl && !isDisambig
                    ? `
                  <div class="infobox-cover" id="heroFigure" title="${isZh ? '点击查看大图' : 'Click to enlarge'}">
                    <img src="${escapeHtml(heroImgUrl)}" alt="${escapeHtml(displayTitle)}" />
                  </div>
                `
                    : ''
                }
                <div class="infobox-panel-header">
                  <div class="infobox-title-block">
                    <div class="infobox-panel-title">${escapeHtml(box.title)}</div>
                    ${
                      box.subtitles?.length
                        ? box.subtitles
                            .map((sub) => `<div class="infobox-panel-subtitle">${escapeHtml(sub)}</div>`)
                            .join('')
                        : ''
                    }
                  </div>
                  <span class="infobox-count">${box.fieldCount} ${isZh ? '项' : 'facts'}</span>
                </div>
                <dl class="infobox-dl">
                  ${renderInfoboxItems(box.items)}
                </dl>
              </div>
            `
              )
              .join('')
          : `
            <div class="infobox-panel">
              <div class="infobox-cover" id="heroFigure" title="${isZh ? '点击查看大图' : 'Click to enlarge'}">
                <img src="${escapeHtml(heroImgUrl)}" alt="${escapeHtml(displayTitle)}" />
              </div>
            </div>
          `;

      infoboxAsideHtml = `
        <aside class="infobox-aside" id="infoboxAside" aria-label="${isZh ? '基础信息' : 'Quick Facts'}">
          ${cardsHtml}
        </aside>
      `;
    }

    $app.innerHTML = `
      <div class="reader-layout ${showRightAside ? 'has-infobox' : ''}" id="readerLayout">
        ${tocHtml}
        <article class="article-column" id="articleColumn">
          <header class="article-masthead">
            <div class="masthead-eyebrow">
              <span class="badge">${source === 'snapshot' ? (isZh ? '真实快照' : 'Snapshot') : (isZh ? '实时 API' : 'Live API')}</span>
              ${isDisambig ? `<span class="badge disambig">${isZh ? '消歧义页' : 'Disambiguation'}</span>` : ''}
              <span>${isZh ? `约 ${cleaned.readMinutes} 分钟` : `${cleaned.readMinutes} min read`}</span>
              <span class="sep">·</span>
              <a href="${escapeHtml(wikiUrl)}" target="_blank" rel="noopener">${isZh ? 'Wikipedia 原站 ↗' : 'Wikipedia ↗'}</a>
              <span class="sep">·</span>
              <a href="${escapeHtml(wikiUrl)}?action=history" target="_blank" rel="noopener">${isZh ? '修订历史' : 'History'}</a>
            </div>
            <h1 class="article-title">${escapeHtml(displayTitle)}</h1>
            ${summary.description ? `<p class="article-desc">${escapeHtml(summary.description)}</p>` : ''}
          </header>

          <div class="wiki-prose" id="wikiProse">${cleaned.html}</div>
        </article>
        ${infoboxAsideHtml}
      </div>
    `;

    // Cover photo -> lightbox
    const heroFig = document.getElementById('heroFigure');
    if (heroFig) {
      heroFig.addEventListener('click', () => openLightbox(state.gallery, 0));
    }

    // TOC smooth jump & scroll spy
    const tocLinks = Array.from($app.querySelectorAll('.toc-link'));
    tocLinks.forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const target = document.getElementById(link.dataset.tocId);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    if (tocLinks.length > 0) {
      const headingEls = cleaned.toc.map((t) => document.getElementById(t.id)).filter(Boolean);
      state.tocObserver = new IntersectionObserver(
        (entries) => {
          const visible = entries.find((en) => en.isIntersecting);
          if (visible) {
            tocLinks.forEach((l) => l.classList.toggle('active', l.dataset.tocId === visible.target.id));
          }
        },
        { rootMargin: '-74px 0px -70% 0px', threshold: 0.1 }
      );
      headingEls.forEach((el) => state.tocObserver.observe(el));
    }

    // Bind clicks & safe hover previews across BOTH prose and right infobox column
    const readerRoot = document.getElementById('readerLayout');
    readerRoot.addEventListener('click', (e) => {
      const red = e.target.closest('a[data-redlink]');
      if (red) {
        e.preventDefault();
        showToast(isZh ? '该词条在维基百科中尚未创建' : 'This page does not exist on Wikipedia yet');
        return;
      }

      const lbTrigger = e.target.closest('[data-lightbox-trigger]');
      if (lbTrigger) {
        e.preventDefault();
        openLightboxBySrc(lbTrigger.dataset.lightboxTrigger, lbTrigger.dataset.lightboxCaption);
        return;
      }

      if (e.target.tagName === 'IMG' && e.target.dataset.lightboxSrc) {
        e.preventDefault();
        openLightboxBySrc(e.target.dataset.lightboxSrc, e.target.dataset.lightboxCaption);
        return;
      }
    });

    bindHoverPreviews(readerRoot);
    const proseEl = document.getElementById('wikiProse');
    initCollapsibleTables(proseEl, isZh);
    initSortableTables(proseEl);
    bindReferencePopovers(readerRoot, isZh);
  } catch (err) {
    $app.innerHTML = `
      <div class="loading-shell">
        <p>${escapeHtml(err.message)}</p>
        <a href="#/">返回首页</a>
      </div>
    `;
  }
}

/* ===== Restore Wikipedia Collapsible Tables in Prose (e.g. Climate / Stats) ===== */
function initCollapsibleTables(container, isZh) {
  if (!container) return;
  container.querySelectorAll('table.mw-collapsible, table.collapsible').forEach((table) => {
    const tbody = table.querySelector(':scope > tbody') || table;
    const rows = Array.from(tbody.querySelectorAll(':scope > tr'));
    if (rows.length <= 1) return;

    const headerRow = rows[0];
    const headerCell = headerRow.querySelector('th, td');
    if (!headerCell) return;

    const bodyRows = rows.slice(1);
    let collapsed =
      table.classList.contains('mw-collapsed') || table.classList.contains('collapsed');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wiki-collapse-toggle';

    const sync = () => {
      btn.textContent = collapsed ? (isZh ? '展开' : 'Show') : (isZh ? '收起' : 'Hide');
      bodyRows.forEach((tr) => {
        tr.style.display = collapsed ? 'none' : '';
      });
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      collapsed = !collapsed;
      sync();
    });

    headerCell.appendChild(btn);
    sync();
  });
}

/* ===== Restore Wikipedia Sortable Tables (table.sortable) ===== */
function initSortableTables(container) {
  if (!container) return;
  container.querySelectorAll('table.sortable').forEach((table) => {
    const tbody = table.querySelector(':scope > tbody') || table;
    const allRows = Array.from(tbody.querySelectorAll(':scope > tr'));
    const thead = table.querySelector(':scope > thead');
    const headerRow = thead ? thead.querySelector('tr:last-child') : allRows[0];
    if (!headerRow) return;

    const headers = Array.from(headerRow.children);
    const dataRows = thead ? allRows : allRows.slice(1);
    if (dataRows.length < 2) return;

    // Skip complex colspan/rowspan tables that can't safely sort by single column
    if (dataRows.some((r) => r.querySelector('[rowspan]'))) return;

    headers.forEach((th, colIdx) => {
      if (th.classList.contains('unsortable')) return;
      th.classList.add('sortable-th');
      const ind = document.createElement('span');
      ind.className = 'sort-indicator';
      ind.textContent = '↕';
      th.appendChild(ind);

      let dir = 0; // 1 asc, -1 desc
      th.addEventListener('click', () => {
        dir = dir === 1 ? -1 : 1;
        headers.forEach((h) => {
          if (h !== th) {
            h.classList.remove('sort-asc', 'sort-desc');
            const s = h.querySelector('.sort-indicator');
            if (s) s.textContent = '↕';
          }
        });
        th.classList.toggle('sort-asc', dir === 1);
        th.classList.toggle('sort-desc', dir === -1);
        ind.textContent = dir === 1 ? '↑' : '↓';

        const parseVal = (cell) => {
          const raw = (cell?.textContent || '').replace(/\[[^\]]*\]/g, '').trim();
          const numStr = raw.replace(/[,，%％\s]/g, '');
          if (numStr && !Number.isNaN(Number(numStr))) {
            return { isNum: true, num: Number(numStr), str: raw };
          }
          return { isNum: false, num: 0, str: raw };
        };

        const sorted = [...dataRows].sort((a, b) => {
          const va = parseVal(a.children[colIdx]);
          const vb = parseVal(b.children[colIdx]);
          if (va.isNum && vb.isNum) return (va.num - vb.num) * dir;
          return va.str.localeCompare(vb.str, 'zh-CN') * dir;
        });
        sorted.forEach((r) => tbody.appendChild(r));
      });
    });
  });
}

/* ===== Footnote Reference Popover (Safe Hover + Click) ===== */
let refCloseTimer = null;
let isOverRefPopover = false;

function hideRefPopover(immediate = false) {
  clearTimeout(refCloseTimer);
  if (immediate) {
    isOverRefPopover = false;
    $refPopover.classList.add('hidden');
  } else {
    refCloseTimer = setTimeout(() => {
      if (!isOverRefPopover) $refPopover.classList.add('hidden');
    }, 240);
  }
}

$refPopover.addEventListener('mouseenter', () => {
  isOverRefPopover = true;
  clearTimeout(refCloseTimer);
});
$refPopover.addEventListener('mouseleave', () => {
  isOverRefPopover = false;
  hideRefPopover(false);
});

function showRefPopover(anchor, isZh) {
  const targetId = anchor.dataset.refTarget;
  if (!targetId) return;
  const noteEl = document.getElementById(targetId);
  if (!noteEl) return;

  hideHoverCard(true);
  clearTimeout(refCloseTimer);
  const label = anchor.textContent.trim();
  const refTextEl = noteEl.querySelector('.mw-reference-text, .reference-text');
  const bodyHtml = refTextEl ? refTextEl.innerHTML : noteEl.innerHTML;

  $refPopover.innerHTML = `
    <div class="ref-popover-head">
      <span>${isZh ? '参考文献 / 注释' : 'Reference'} ${escapeHtml(label)}</span>
    </div>
    <div class="ref-popover-body">${bodyHtml}</div>
    <div class="ref-popover-foot">
      <a href="#${escapeHtml(targetId)}" id="refJumpBottom">${isZh ? '定位到底部文献 ↓' : 'Jump to reference ↓'}</a>
    </div>
  `;
  $refPopover.classList.remove('hidden');

  const rect = anchor.getBoundingClientRect();
  const popW = $refPopover.offsetWidth || 390;
  const popH = $refPopover.offsetHeight || 160;
  let left = rect.left + rect.width / 2 - popW / 2;
  if (left + popW > window.innerWidth - 16) left = window.innerWidth - popW - 16;
  if (left < 16) left = 16;
  let top = rect.bottom + 8;
  if (top + popH > window.innerHeight - 16) top = rect.top - popH - 8;
  if (top < 16) top = 16;

  $refPopover.style.left = `${left}px`;
  $refPopover.style.top = `${top}px`;

  const jumpBtn = document.getElementById('refJumpBottom');
  if (jumpBtn) {
    jumpBtn.addEventListener('click', (e) => {
      e.preventDefault();
      hideRefPopover(true);
      noteEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
}

function bindReferencePopovers(container, isZh) {
  if (!container) return;
  container.addEventListener('click', (e) => {
    const refLink = e.target.closest('a.wiki-ref-link');
    if (!refLink) return;
    e.preventDefault();
    showRefPopover(refLink, isZh);
  });
  container.addEventListener('mouseover', (e) => {
    const refLink = e.target.closest('a.wiki-ref-link');
    if (!refLink) return;
    showRefPopover(refLink, isZh);
  });
  container.addEventListener('mouseout', (e) => {
    const refLink = e.target.closest('a.wiki-ref-link');
    if (!refLink) return;
    const next = e.relatedTarget;
    if (next && ($refPopover.contains(next) || refLink.contains(next))) return;
    hideRefPopover(false);
  });
}

/* ===== Full Search View ===== */
async function renderSearchView(lang, query) {
  $app.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>正在搜索「${escapeHtml(query)}」…</p></div>`;
  try {
    const results = await searchPages(lang, query);
    $app.innerHTML = `
      <div class="search-page">
        <h1>${lang === 'zh' ? `搜索结果：${escapeHtml(query)}` : `Search: ${escapeHtml(query)}`}</h1>
        ${
          results.length === 0
            ? `<p style="color:var(--text-secondary)">未找到相关词条。</p>`
            : results
                .map(
                  (r) => `
              <div class="search-result-card" data-open-wiki="${escapeHtml(r.key)}">
                ${
                  r.thumbnail
                    ? `<img class="search-result-thumb" src="${escapeHtml(r.thumbnail)}" alt="" />`
                    : ''
                }
                <div>
                  <div class="search-result-title">${escapeHtml(r.title)}</div>
                  <div class="search-result-snippet">${r.excerpt || escapeHtml(r.description)}</div>
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>
    `;
    $app.querySelectorAll('[data-open-wiki]').forEach((card) => {
      card.addEventListener('click', () =>
        navigate(`#/wiki/${lang}/${encodeURIComponent(card.dataset.openWiki)}`)
      );
    });
  } catch (err) {
    $app.innerHTML = `<div class="loading-shell"><p>${escapeHtml(err.message)}</p><a href="#/">返回首页</a></div>`;
  }
}

/* ===== Safe Hover Preview Card (with Grace Delay + Pointer Transit Protection) ===== */
let openHoverTimer = null;
let closeHoverTimer = null;
let activeHoverAnchor = null;
let isPointerOverCard = false;

function cancelCloseHover() {
  clearTimeout(closeHoverTimer);
  closeHoverTimer = null;
}

function scheduleCloseHover(delay = 260) {
  clearTimeout(openHoverTimer);
  cancelCloseHover();
  closeHoverTimer = setTimeout(() => {
    if (!isPointerOverCard) {
      hideHoverCard(true);
    }
  }, delay);
}

function hideHoverCard(immediate = false) {
  clearTimeout(openHoverTimer);
  if (immediate) {
    cancelCloseHover();
    activeHoverAnchor = null;
    isPointerOverCard = false;
    $hoverCard.classList.add('hidden');
  } else {
    scheduleCloseHover(240);
  }
}

$hoverCard.addEventListener('mouseenter', () => {
  isPointerOverCard = true;
  cancelCloseHover();
});

$hoverCard.addEventListener('mouseleave', () => {
  isPointerOverCard = false;
  scheduleCloseHover(180);
});

function positionHoverCard(anchor) {
  const rect = anchor.getBoundingClientRect();
  const cardW = 360;
  const cardH = $hoverCard.offsetHeight || 240;
  const gap = 8;

  let left = rect.left + rect.width / 2 - cardW / 2;
  if (left + cardW > window.innerWidth - 16) left = window.innerWidth - cardW - 16;
  if (left < 16) left = 16;

  let top = rect.bottom + gap;
  if (top + cardH > window.innerHeight - 16) {
    top = rect.top - cardH - gap;
  }
  if (top < 16) top = 16;

  $hoverCard.style.left = `${left}px`;
  $hoverCard.style.top = `${top}px`;
}

function bindHoverPreviews(container) {
  container.addEventListener('mouseover', async (e) => {
    const a = e.target.closest('a[data-wiki-title]');
    if (!a) return;

    cancelCloseHover();
    hideRefPopover(true);
    if (a === activeHoverAnchor && !$hoverCard.classList.contains('hidden')) return;

    activeHoverAnchor = a;
    clearTimeout(openHoverTimer);

    const title = a.dataset.wikiTitle;
    const lang = a.dataset.wikiLang || state.lang;
    const isZh = lang === 'zh';
    const initialHash = `#/wiki/${lang}/${encodeURIComponent(title)}`;

    // Show instant placeholder card immediately (0ms delay) while fetching if not cached
    $hoverCard.innerHTML = `
      <div class="hover-card-inner">
        <div class="hover-card-body">
          <a class="hover-card-title" href="${initialHash}">${escapeHtml(title.replace(/_/g, ' '))}</a>
          <div class="hover-card-skeleton">
            <span class="skel-line"></span>
            <span class="skel-line short"></span>
          </div>
        </div>
      </div>
    `;
    $hoverCard.classList.remove('hidden');
    positionHoverCard(a);

    const summary = await getSummary(lang, title);
    if (!summary || activeHoverAnchor !== a) return;

    const canonical = summary.titles?.canonical || title;
    const targetHash = `#/wiki/${lang}/${encodeURIComponent(canonical)}`;

    $hoverCard.innerHTML = `
      <div class="hover-card-inner">
        ${
          summary.thumbnail?.source
            ? `<img class="hover-card-img" src="${escapeHtml(summary.thumbnail.source)}" alt="" />`
            : ''
        }
        <div class="hover-card-body">
          <a class="hover-card-title" href="${targetHash}">${escapeHtml(summary.title || title)}</a>
          <p class="hover-card-extract">${escapeHtml(summary.extract || summary.description || '')}</p>
          <div class="hover-card-footer">
            <span>${escapeHtml(summary.description || (isZh ? '维基百科词条' : 'Wikipedia article'))}</span>
            <a href="${targetHash}">${isZh ? '阅读全文 →' : 'Read →'}</a>
          </div>
        </div>
      </div>
    `;
    $hoverCard.classList.remove('hidden');
    positionHoverCard(a);
  });

  container.addEventListener('mouseout', (e) => {
    const a = e.target.closest('a[data-wiki-title]');
    if (!a) return;
    // If moving to a child inside the same anchor or directly into the hover card, do not close
    const next = e.relatedTarget;
    if (next && (a.contains(next) || $hoverCard.contains(next))) return;
    if (a === activeHoverAnchor) {
      scheduleCloseHover(260);
    }
  });
}

/* ===== Media Lightbox ===== */
function openLightbox(items, index = 0) {
  if (!items || !items.length) return;
  state.gallery = items;
  state.galleryIndex = Math.max(0, Math.min(index, items.length - 1));
  updateLightboxView();
  $lightbox.classList.remove('hidden');
}

function openLightboxBySrc(src, caption) {
  const idx = state.gallery.findIndex((g) => g.src === src);
  if (idx >= 0) {
    openLightbox(state.gallery, idx);
  } else {
    openLightbox([{ src, caption: caption || '' }], 0);
  }
}

function updateLightboxView() {
  const item = state.gallery[state.galleryIndex];
  if (!item) return;
  $lightboxImg.src = item.src;
  $lightboxCaption.textContent = item.caption || '';
  document.getElementById('lightboxPrev').classList.toggle('hidden', state.gallery.length <= 1);
  document.getElementById('lightboxNext').classList.toggle('hidden', state.gallery.length <= 1);
}

function closeLightbox() {
  $lightbox.classList.add('hidden');
  $lightboxImg.src = '';
}

document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
document.getElementById('lightboxPrev').addEventListener('click', () => {
  state.galleryIndex = (state.galleryIndex - 1 + state.gallery.length) % state.gallery.length;
  updateLightboxView();
});
document.getElementById('lightboxNext').addEventListener('click', () => {
  state.galleryIndex = (state.galleryIndex + 1) % state.gallery.length;
  updateLightboxView();
});
$lightbox.addEventListener('click', (e) => {
  if (e.target === $lightbox) closeLightbox();
});

/* ===== Recent Reading History ===== */
function getRecentArticles(lang) {
  try {
    const all = JSON.parse(localStorage.getItem('folio_recent') || '[]');
    return all.filter((x) => x.lang === lang).slice(0, 5);
  } catch {
    return [];
  }
}

function recordRecentArticle(entry) {
  try {
    const all = JSON.parse(localStorage.getItem('folio_recent') || '[]');
    const filtered = all.filter((x) => !(x.lang === entry.lang && x.key === entry.key));
    filtered.unshift(entry);
    localStorage.setItem('folio_recent', JSON.stringify(filtered.slice(0, 12)));
  } catch {
    // ignore storage quota errors
  }
}

/* ===== Global Search Autocomplete (0ms Local/Recent + 80ms Live + AbortController + Keyboard Nav) ===== */
let searchDebounce = null;
let searchAbortController = null;
let activeSearchIdx = -1;

function renderSearchDropdownItems(items, { sectionTitle = '', loading = false, query = '' } = {}) {
  const isZh = state.lang === 'zh';
  activeSearchIdx = -1;

  let html = '';
  if (sectionTitle) {
    html += `<div class="search-section-label">${escapeHtml(sectionTitle)}</div>`;
  }

  if (items.length > 0) {
    html += items
      .map(
        (h) => `
        <div class="search-item" data-key="${escapeHtml(h.key)}">
          ${
            h.thumbnail
              ? `<img class="search-item-thumb" src="${escapeHtml(h.thumbnail)}" alt="" />`
              : `<div class="search-item-thumb placeholder">${escapeHtml(h.title.slice(0, 1))}</div>`
          }
          <div class="search-item-body">
            <div class="search-item-title">${escapeHtml(h.title)}</div>
            <div class="search-item-desc">${escapeHtml(h.description || '')}</div>
          </div>
          ${
            h.isRecent
              ? `<span class="search-item-tag recent">${isZh ? '最近' : 'Recent'}</span>`
              : h.isLocal
              ? `<span class="search-item-tag">${isZh ? '快照' : 'Instant'}</span>`
              : ''
          }
        </div>
      `
      )
      .join('');
  }

  if (loading) {
    html += `
      <div class="search-loading-row">
        <span class="search-mini-spinner"></span>
        <span>${isZh ? `正在实时检索「${escapeHtml(query)}」…` : `Searching Wikipedia for "${escapeHtml(query)}"…`}</span>
      </div>
    `;
  } else if (items.length === 0 && query) {
    html += `
      <div class="search-item" data-fullsearch="${escapeHtml(query)}">
        <div class="search-item-body">
          <div class="search-item-desc">${
            isZh ? `按回车进行全文搜索「${escapeHtml(query)}」` : `Press Enter to full-text search "${escapeHtml(query)}"`
          }</div>
        </div>
      </div>
    `;
  }

  $searchDropdown.innerHTML = html;
  $searchDropdown.classList.toggle('hidden', !html);
}

async function openIdleSearchSuggestions() {
  await loadLocalIndex().catch(() => {});
  const lang = state.lang;
  const isZh = lang === 'zh';
  const recents = getRecentArticles(lang).map((r) => ({ ...r, isRecent: true }));
  const locals = getLocalMatchesSync(lang, '');
  const seen = new Set(recents.map((r) => r.key));
  const merged = [...recents, ...locals.filter((l) => !seen.has(l.key))].slice(0, 6);

  if (merged.length > 0) {
    renderSearchDropdownItems(merged, {
      sectionTitle: recents.length
        ? (isZh ? '最近阅读与精选推荐' : 'Recent & Curated')
        : (isZh ? '精选推荐词条' : 'Curated Articles'),
    });
  }
}

function updateActiveSearchItem() {
  const rows = Array.from($searchDropdown.querySelectorAll('.search-item'));
  rows.forEach((row, i) => row.classList.toggle('active', i === activeSearchIdx));
}

$searchInput.addEventListener('focus', () => {
  if (!$searchInput.value.trim()) {
    openIdleSearchSuggestions();
  } else if ($searchDropdown.innerHTML.trim()) {
    $searchDropdown.classList.remove('hidden');
  }
});

$searchInput.addEventListener('input', () => {
  const q = $searchInput.value.trim();
  clearTimeout(searchDebounce);
  if (searchAbortController) {
    searchAbortController.abort();
    searchAbortController = null;
  }

  if (!q) {
    openIdleSearchSuggestions();
    return;
  }

  const lang = state.lang;
  // 1. 0ms instant hit from cache, recent history, or local snapshot
  const cached = getCachedSearchSync(lang, q);
  if (cached) {
    renderSearchDropdownItems(cached, { query: q });
    return;
  }

  const recentHits = getRecentArticles(lang)
    .filter((r) => r.title.toLowerCase().includes(q.toLowerCase()))
    .map((r) => ({ ...r, isRecent: true }));
  const localHits = getLocalMatchesSync(lang, q);
  const seen = new Set(recentHits.map((r) => r.key));
  const instantHits = [...recentHits, ...localHits.filter((l) => !seen.has(l.key))];

  renderSearchDropdownItems(instantHits, { loading: true, query: q });

  // 2. 80ms fast debounce for live Wikipedia API with AbortController
  searchDebounce = setTimeout(async () => {
    const controller = new AbortController();
    searchAbortController = controller;
    try {
      const hits = await searchTitles(lang, q, controller.signal);
      if (controller.signal.aborted || $searchInput.value.trim() !== q) return;
      renderSearchDropdownItems(hits, { query: q });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      renderSearchDropdownItems(instantHits, { query: q });
    }
  }, 80);
});

$searchDropdown.addEventListener('click', (e) => {
  const item = e.target.closest('.search-item');
  if (!item) return;
  const key = item.dataset.key;
  const fullQ = item.dataset.fullsearch;
  $searchDropdown.classList.add('hidden');
  $searchInput.value = '';
  if (key) {
    navigate(`#/wiki/${state.lang}/${encodeURIComponent(key)}`);
  } else if (fullQ) {
    navigate(`#/search/${state.lang}/${encodeURIComponent(fullQ)}`);
  }
});

$searchInput.addEventListener('keydown', (e) => {
  const rows = Array.from($searchDropdown.querySelectorAll('.search-item'));

  if (e.key === 'ArrowDown' && rows.length > 0) {
    e.preventDefault();
    activeSearchIdx = (activeSearchIdx + 1) % rows.length;
    updateActiveSearchItem();
    return;
  }
  if (e.key === 'ArrowUp' && rows.length > 0) {
    e.preventDefault();
    activeSearchIdx = (activeSearchIdx - 1 + rows.length) % rows.length;
    updateActiveSearchItem();
    return;
  }
  if (e.key === 'Enter') {
    if (activeSearchIdx >= 0 && rows[activeSearchIdx]) {
      e.preventDefault();
      rows[activeSearchIdx].click();
      return;
    }
    const q = $searchInput.value.trim();
    if (!q) return;
    $searchDropdown.classList.add('hidden');
    navigate(`#/search/${state.lang}/${encodeURIComponent(q)}`);
  } else if (e.key === 'Escape') {
    $searchDropdown.classList.add('hidden');
    $searchInput.blur();
  }
});

/* ===== Topbar Controls & Shortcuts ===== */
document.querySelectorAll('.lang-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const newLang = btn.dataset.lang;
    if (newLang === state.lang) return;
    state.lang = newLang;
    localStorage.setItem('folio_lang', newLang);
    applyPreferences();
    if (parseRoute().view === 'home') {
      renderHomeView();
    } else {
      navigate('#/');
    }
  });
});

const $appearancePopover = document.getElementById('appearancePopover');
document.getElementById('appearanceBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  $appearancePopover.classList.toggle('hidden');
});

document.querySelectorAll('.theme-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.theme = btn.dataset.theme;
    localStorage.setItem('folio_theme', state.theme);
    applyPreferences();
  });
});

document.querySelectorAll('.font-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.font = btn.dataset.font;
    localStorage.setItem('folio_font', state.font);
    applyPreferences();
  });
});

if ($weightSlider) {
  $weightSlider.addEventListener('input', () => {
    state.weight = Number($weightSlider.value);
    localStorage.setItem('folio_weight', String(state.weight));
    applyPreferences();
  });
}

document.querySelectorAll('.weight-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.weight = Number(btn.dataset.weight);
    localStorage.setItem('folio_weight', String(state.weight));
    applyPreferences();
  });
});

document.getElementById('randomBtn').addEventListener('click', async () => {
  try {
    showToast(state.lang === 'zh' ? '正在抽取随机词条…' : 'Picking a random article…');
    const summary = await getRandomSummary(state.lang);
    const canonical = summary.titles?.canonical || summary.title;
    navigate(`#/wiki/${state.lang}/${encodeURIComponent(canonical)}`);
  } catch {
    showToast('随机词条加载失败，请检查网络');
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.appearance-wrap')) $appearancePopover.classList.add('hidden');
  if (!e.target.closest('.topbar-search')) $searchDropdown.classList.add('hidden');
  if (!e.target.closest('.ref-popover') && !e.target.closest('.wiki-ref-link')) hideRefPopover(true);
});

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== $searchInput && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    $searchInput.focus();
  } else if (e.key === 'Escape' && !$lightbox.classList.contains('hidden')) {
    closeLightbox();
  }
});

// Reading progress bar
window.addEventListener('scroll', () => {
  if (parseRoute().view !== 'article') {
    $progress.style.width = '0%';
    return;
  }
  const scrollTop = window.scrollY;
  const docH = document.documentElement.scrollHeight - window.innerHeight;
  const pct = docH > 0 ? Math.min(100, Math.max(0, (scrollTop / docH) * 100)) : 0;
  $progress.style.width = `${pct}%`;
}, { passive: true });

window.addEventListener('hashchange', renderRoute);

// Init
applyPreferences();
renderRoute();
