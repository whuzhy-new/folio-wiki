import {
  loadLocalIndex,
  loadFeeds,
  refreshFeedsLive,
  getArticle,
  getSummary,
  getLangLink,
  getLocalMatchesSync,
  getCachedSearchSync,
  searchTitles,
  searchPages,
  getRandomSummary,
  setVariant,
} from './api.js';
import { cleanWikipediaHtml } from './parser.js';
import { t, setUiLang, applyStaticI18n } from './i18n.js';
import { createFinder } from './findbar.js';
import {
  EASE,
  prefersReducedMotion,
  openOverlay,
  closeOverlay,
  collapseAndRemove,
  setDetailsOpen,
  enhanceAllDetails,
  withViewTransition,
} from './motion.js';

/* ===== Safe storage helpers ===== */
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      /* private mode / quota */
    }
  },
};

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const THEMES = ['auto', 'light', 'sepia', 'dark'];
const FONTS = ['sm', 'md', 'lg', 'xl', 'xxl'];
const LEADINGS = ['tight', 'normal', 'loose'];
const MEASURES = ['narrow', 'normal', 'wide'];
const VARIANTS = ['zh-cn', 'zh-tw', 'zh-hk', 'zh-sg'];
const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);

const state = {
  lang: pick(store.get('folio_lang', 'zh'), ['zh', 'en'], 'zh'),
  theme: pick(store.get('folio_theme', 'auto'), THEMES, 'auto'),
  font: pick(store.get('folio_font', 'md'), FONTS, 'md'),
  leading: pick(store.get('folio_leading', 'normal'), LEADINGS, 'normal'),
  measure: pick(store.get('folio_measure', 'normal'), MEASURES, 'normal'),
  weight: Number(store.get('folio_weight', 400)) || 400,
  variant: pick(store.get('folio_variant', 'zh-cn'), VARIANTS, 'zh-cn'),
  focus: store.get('folio_focus', '0') === '1',
  gallery: [],
  galleryIndex: 0,
  headingEls: [],
  tocItems: [],
  currentArticle: null, // { lang, key, url }
};

const $app = document.getElementById('app');
const $topbar = document.getElementById('topbar');
const $searchInput = document.getElementById('globalSearchInput');
const $searchDropdown = document.getElementById('searchDropdown');
const $hoverCard = document.getElementById('hoverCard');
const $refPopover = document.getElementById('refPopover');
const $lightbox = document.getElementById('lightbox');
const $lightboxImg = document.getElementById('lightboxImg');
const $lightboxCaption = document.getElementById('lightboxCaption');
const $lightboxFile = document.getElementById('lightboxFile');
const $toast = document.getElementById('toast');
const $progress = document.getElementById('readingProgress');
const $weightSlider = document.getElementById('weightSlider');
const $weightValueLabel = document.getElementById('weightValueLabel');
const $findBtn = document.getElementById('findBtn');
const $offlineBar = document.getElementById('offlineBar');
const $dataStatus = document.getElementById('dataStatusMeta');

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const articleHash = (lang, key, section = '') =>
  `#/wiki/${lang}/${encodeURIComponent(key)}${section ? `?s=${encodeURIComponent(section)}` : ''}`;
const searchHash = (lang, q) => `#/search/${lang}/${encodeURIComponent(q)}`;

let toastTimer = null;
function showToast(msg) {
  const wasOpen = !$toast.classList.contains('hidden') && $toast.dataset.animState === 'open';
  $toast.textContent = msg;
  openOverlay($toast, {
    from: { opacity: 0, transform: 'translate(-50%, 16px) scale(0.94)' },
    to: { opacity: 1, transform: 'translate(-50%, 0) scale(1)' },
    duration: 300,
    easing: EASE.spring,
  });
  if (wasOpen && !prefersReducedMotion() && typeof $toast.animate === 'function') {
    $toast.animate(
      [
        { transform: 'translate(-50%, 0) scale(1.04)' },
        { transform: 'translate(-50%, 0) scale(1)' },
      ],
      { duration: 220, easing: EASE.outExpo }
    );
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    closeOverlay($toast, {
      from: { opacity: 1, transform: 'translate(-50%, 0) scale(1)' },
      to: { opacity: 0, transform: 'translate(-50%, 10px) scale(0.96)' },
      duration: 200,
    });
  }, 2600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/* ===== Theme, Font, Leading, Measure, Weight, Variant, Focus ===== */
const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
const THEME_COLORS = { light: '#faf9f6', sepia: '#f4efe6', dark: '#131312' };

function resolvedTheme() {
  return state.theme === 'auto' ? (darkMq.matches ? 'dark' : 'light') : state.theme;
}

function applyPreferences() {
  const root = document.documentElement;
  const theme = resolvedTheme();
  root.dataset.theme = theme;
  root.dataset.font = state.font;
  root.dataset.leading = state.leading;
  root.dataset.measure = state.measure;
  root.dataset.focus = state.focus ? '1' : '0';
  root.style.setProperty('--reader-font-weight', String(state.weight));
  document.getElementById('themeColorMeta')?.setAttribute('content', THEME_COLORS[theme] || '#faf9f6');

  setUiLang(state.lang);
  setVariant(state.variant);
  applyStaticI18n();

  if ($weightSlider) $weightSlider.value = String(state.weight);
  if ($weightValueLabel) $weightValueLabel.textContent = String(state.weight);

  const mark = (sel, attr, value) =>
    document.querySelectorAll(sel).forEach((b) => b.classList.toggle('active', b.dataset[attr] === value));
  mark('.theme-pill', 'theme', state.theme);
  mark('.font-pill', 'font', state.font);
  mark('.leading-pill', 'leading', state.leading);
  mark('.measure-pill', 'measure', state.measure);
  mark('.variant-pill', 'variant', state.variant);
  document
    .querySelectorAll('.weight-pill')
    .forEach((b) => b.classList.toggle('active', Number(b.dataset.weight) === state.weight));
  document.querySelectorAll('.lang-btn').forEach((b) => {
    const on = b.dataset.lang === state.lang;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  document.querySelector('.lang-switch')?.setAttribute('data-active-lang', state.lang);
  document.getElementById('variantSection')?.classList.toggle('hidden', state.lang !== 'zh');
  const focusToggle = document.getElementById('focusToggle');
  if (focusToggle) focusToggle.checked = state.focus;
  $searchInput.placeholder = t('searchPlaceholder');
  updateOnlineStatus(false);
}

darkMq.addEventListener?.('change', () => {
  if (state.theme === 'auto') applyPreferences();
});

function setPref(key, value) {
  state[key] = value;
  store.set(`folio_${key}`, key === 'focus' ? (value ? '1' : '0') : value);
  if (key === 'focus' && parseRoute().view === 'article') {
    withViewTransition(() => applyPreferences());
  } else {
    applyPreferences();
  }
}

/* ===== Online / offline indicator ===== */
function updateOnlineStatus(announce = true) {
  const online = navigator.onLine !== false;
  $offlineBar.classList.toggle('hidden', online);
  $offlineBar.textContent = online ? '' : t('offline');
  if ($dataStatus) $dataStatus.textContent = online ? '' : t('offline');
  if (announce && online) showToast(t('backOnline'));
}
window.addEventListener('online', () => updateOnlineStatus(true));
window.addEventListener('offline', () => updateOnlineStatus(false));

/* ===== Routing ===== */
let renderToken = 0;
let forwardNav = false; // true when user followed a link / used navigate(); false for back/forward/reload
let currentHash = null;
const scrollPositions = (() => {
  try {
    return JSON.parse(sessionStorage.getItem('folio_scroll') || '{}');
  } catch {
    return {};
  }
})();

function persistScrollPositions() {
  try {
    sessionStorage.setItem('folio_scroll', JSON.stringify(scrollPositions));
  } catch {
    /* ignore */
  }
}
window.addEventListener('pagehide', () => {
  if (currentHash !== null) scrollPositions[currentHash] = window.scrollY;
  persistScrollPositions();
});

function navigate(hash) {
  forwardNav = true;
  window.location.hash = hash;
}

// Any in-app link click counts as forward navigation (so we land at the top / section, not a stale position)
document.addEventListener(
  'click',
  (e) => {
    const a = e.target.closest?.('a[href^="#/"]');
    if (a && !e.defaultPrevented) forwardNav = true;
  },
  true
);

function parseRoute() {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  const langOk = (l) => (l === 'zh' || l === 'en' ? l : state.lang);
  if (hash.startsWith('/wiki/')) {
    const rest = hash.slice(6);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      const lang = langOk(rest.slice(0, slashIdx));
      let tail = rest.slice(slashIdx + 1);
      let section = '';
      const q = tail.indexOf('?s=');
      if (q >= 0) {
        section = safeDecode(tail.slice(q + 3));
        tail = tail.slice(0, q);
      }
      return { view: 'article', lang, title: safeDecode(tail), section };
    }
  }
  if (hash.startsWith('/search/')) {
    const rest = hash.slice(8);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      return {
        view: 'search',
        lang: langOk(rest.slice(0, slashIdx)),
        query: safeDecode(rest.slice(slashIdx + 1)),
      };
    }
  }
  return { view: 'home' };
}

function restoreScroll(y) {
  window.scrollTo({ top: y, behavior: 'instant' });
  // images / late layout can shift the page; re-apply a couple of times
  [350, 1000].forEach((ms) =>
    setTimeout(() => {
      if (Math.abs(window.scrollY - y) > 40 && document.documentElement.scrollHeight > y) {
        window.scrollTo({ top: y, behavior: 'instant' });
      }
    }, ms)
  );
}

function scrollToSection(id) {
  const find = () =>
    document.getElementById(id) ||
    document.getElementById(id.replace(/ /g, '_')) ||
    document.getElementById(id.replace(/_/g, ' '));
  const go = (smooth) => {
    const el = find();
    if (!el) return false;
    let d = el.closest('details');
    while (d) {
      d.open = true;
      d = d.parentElement?.closest('details');
    }
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block: 'start' });
    return true;
  };
  if (!go(false)) return;
  setTimeout(() => go(false), 400);
}

async function renderRoute() {
  const token = ++renderToken;
  const isForward = forwardNav;
  forwardNav = false;

  if (currentHash !== null) scrollPositions[currentHash] = window.scrollY;
  const nextHash = window.location.hash || '#/';

  hideHoverCard(true);
  hideRefPopover(true);
  finder.reset();
  state.headingEls = [];
  state.tocItems = [];
  state.currentArticle = null;
  $progress.style.width = '0%';
  document.documentElement.classList.remove('topbar-hidden');
  $topbar.classList.remove('search-open');

  const route = parseRoute();
  $findBtn.classList.toggle('hidden', route.view !== 'article');

  if (route.view === 'article') {
    if (route.lang && route.lang !== state.lang) {
      state.lang = route.lang;
      store.set('folio_lang', state.lang);
      applyPreferences();
    }
    await renderArticleView(route.lang, route.title, token);
  } else if (route.view === 'search') {
    if (route.lang !== state.lang) {
      state.lang = route.lang;
      store.set('folio_lang', state.lang);
      applyPreferences();
    }
    await renderSearchView(route.lang, route.query, token);
  } else {
    await renderHomeView(token);
  }
  if (token !== renderToken) return;

  currentHash = nextHash;
  if (route.view === 'article' && route.section) {
    scrollToSection(route.section);
  } else if (!isForward && scrollPositions[nextHash] != null) {
    restoreScroll(scrollPositions[nextHash]);
  } else {
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (route.view === 'article' && isForward) maybeOfferResume();
  }
}

/* ===== Error panel ===== */
function renderError(err, { lang = state.lang, title = '', retry = null } = {}) {
  const kind = err?.kind || 'network';
  const langName = lang === 'zh' ? '中文' : 'English';
  const map = {
    notfound: ['errNotFoundTitle', 'errNotFoundBody'],
    network: ['errNetworkTitle', 'errNetworkBody'],
    ratelimit: ['errRateTitle', 'errRateBody'],
    server: ['errServerTitle', 'errServerBody'],
  };
  const [tk, bk] = map[kind] || map.network;
  const prettyTitle = title.replace(/_/g, ' ');
  $app.innerHTML = `
    <div class="error-panel">
      <div class="error-icon" aria-hidden="true">${kind === 'notfound' ? '∅' : '⚠'}</div>
      <h1>${escapeHtml(t(tk))}</h1>
      <p>${escapeHtml(t(bk, { title: prettyTitle, lang: langName }))}</p>
      <div class="error-actions">
        ${retry ? `<button class="btn primary" id="errRetry">${escapeHtml(t('retry'))}</button>` : ''}
        ${
          kind === 'notfound' && prettyTitle
            ? `<a class="btn" href="${searchHash(lang, prettyTitle)}">${escapeHtml(t('trySearch', { title: prettyTitle }))}</a>`
            : ''
        }
        <a class="btn" href="#/">${escapeHtml(t('goHome'))}</a>
        ${
          title
            ? `<a class="btn ghost" target="_blank" rel="noopener" href="https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}">${escapeHtml(t('openOnWikipedia'))}</a>`
            : ''
        }
      </div>
    </div>
  `;
  document.getElementById('errRetry')?.addEventListener('click', retry);
}

/* ===== Home View ===== */
async function renderHomeView(token) {
  document.title = `Folio — ${t('heroTitle')}`;
  $app.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>${escapeHtml(t('loadingHome'))}</p></div>`;
  const lang = state.lang;
  let indexData;
  let feedsData;
  try {
    [indexData, feedsData] = await Promise.all([loadLocalIndex(), loadFeeds()]);
  } catch (err) {
    if (token !== renderToken) return;
    renderError({ kind: 'network' }, { lang, retry: () => renderRoute() });
    return;
  }
  if (token !== renderToken) return;

  paintHome(indexData, feedsData);

  // Refresh "daily discovery" from the live API in the background (silently keeps snapshot on failure)
  refreshFeedsLive(lang).then((info) => {
    if (info && token === renderToken && state.lang === lang && parseRoute().view === 'home') {
      paintHome(indexData, feedsData);
    }
  });
}

function paintHome(indexData, feedsData) {
  const lang = state.lang;
  const isZh = lang === 'zh';
  const feed = feedsData[lang];
  const onThisDay = feedsData[lang === 'zh' ? 'zhOnThisDay' : 'enOnThisDay'];
  const curated = indexData.articles.filter((a) => a.lang === lang && a.type !== 'disambiguation');
  const recents = getRecentArticles(lang, 4);

  const live = feedsData.liveInfo?.[lang];
  const feedDateLabel = live
    ? live.isToday
      ? t('feedLive', { date: live.date })
      : live.date
    : t('feedSnapshot', { date: feedsData.date });

  const tfa = feed?.tfa || null;
  const potd = feed?.image || null;
  const mostread = (feed?.mostread?.articles || []).slice(0, 6);
  const events = (onThisDay?.selected || []).slice(0, 6);

  const recentHtml = recents.length
    ? `
      <div class="section-header"><h2>${escapeHtml(t('continueReading'))}</h2></div>
      <section class="resume-grid">
        ${recents
          .map((r) => {
            const pct = Math.round(r.pct || 0);
            return `
          <a class="resume-card" href="${articleHash(r.lang, r.key)}">
            <div class="rc-thumb">${
              r.thumbnail
                ? `<img src="${escapeHtml(r.thumbnail)}" alt="" loading="lazy" />`
                : `<span>${escapeHtml((r.title || '?').slice(0, 1))}</span>`
            }</div>
            <div class="rc-body">
              <div class="rc-title">${escapeHtml(r.title)}</div>
              <div class="rc-desc">${escapeHtml(r.description || '')}</div>
              ${
                pct > 2
                  ? `<div class="rc-meta">${escapeHtml(t('continueAt', { pct }))}</div><div class="rc-bar"><span style="width:${Math.min(100, pct)}%"></span></div>`
                  : ''
              }
            </div>
          </a>`;
          })
          .join('')}
      </section>`
    : '';

  const curatedHtml = curated
    .map(
      (item) => `
      <a class="curated-card" href="${articleHash(item.lang, item.canonical)}">
        <div class="curated-cover">
          ${
            item.thumbnail
              ? `<img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />`
              : `<div class="curated-cover-fallback">${escapeHtml(item.title.slice(0, 1))}</div>`
          }
        </div>
        <div class="curated-body">
          <div class="curated-title">${escapeHtml(item.title)}</div>
          <div class="curated-desc">${escapeHtml(item.description || item.extract)}</div>
        </div>
      </a>`
    )
    .join('');

  const tfaHtml = tfa
    ? `
      <article class="feature-card" data-open-wiki="${escapeHtml(tfa.titles?.canonical || tfa.title)}" tabindex="0" role="link">
        ${
          tfa.thumbnail?.source
            ? `<div class="feature-card-img"><img src="${escapeHtml(tfa.originalimage?.source || tfa.thumbnail.source)}" alt="" /></div>`
            : ''
        }
        <div class="feature-card-body">
          <div class="eyebrow">${escapeHtml(t('featuredArticle'))}</div>
          <h3>${escapeHtml(tfa.titles?.normalized || tfa.title)}</h3>
          <p>${escapeHtml(tfa.extract || '')}</p>
        </div>
      </article>`
    : potd
    ? `
      <article class="feature-card" id="potdCard" tabindex="0" role="button">
        <div class="feature-card-img"><img src="${escapeHtml(potd.image?.source || potd.thumbnail?.source || '')}" alt="" /></div>
        <div class="feature-card-body">
          <div class="eyebrow">${escapeHtml(t('pictureOfDay'))}</div>
          <h3>${escapeHtml(potd.title?.replace(/^File:/, '') || t('commonsFeatured'))}</h3>
          <p>${escapeHtml(potd.description?.text || '')}</p>
        </div>
      </article>`
    : '';

  const mostreadHtml = mostread.length
    ? `
      <div class="panel-card">
        <div class="eyebrow">${escapeHtml(t('mostRead'))}</div>
        <ol class="rank-list">
          ${mostread
            .map(
              (m, i) => `
            <li class="rank-item" data-open-wiki="${escapeHtml(m.titles?.canonical || m.title)}" tabindex="0" role="link">
              <span class="rank-num">${i + 1}</span>
              <div>
                <div class="rank-title">${escapeHtml(m.titles?.normalized || m.title)}</div>
                <div class="rank-sub">${escapeHtml(m.description || m.extract || '')}</div>
              </div>
            </li>`
            )
            .join('')}
        </ol>
      </div>`
    : '';

  const eventsHtml = events.length
    ? `
      <div class="section-header">
        <h2>${escapeHtml(t('onThisDay'))}</h2>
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
                    `<a class="chip" href="${articleHash(lang, p.titles?.canonical || p.title)}">${escapeHtml(p.titles?.normalized || p.title)}</a>`
                )
                .join('')}
            </div>
          </div>`
          )
          .join('')}
      </div>`
    : '';

  $app.innerHTML = `
    <div class="home-container">
      <section class="home-hero">
        <h1>${escapeHtml(t('heroTitle'))}</h1>
        <p>${escapeHtml(t('heroSub'))}</p>
        <button class="hero-search" id="heroSearch" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.35-4.35"></path></svg>
          <span>${escapeHtml(t('searchToggle'))}…</span>
          <kbd>/</kbd>
        </button>
      </section>

      ${recentHtml}

      <div class="section-header"><h2>${escapeHtml(t('featured'))}</h2></div>
      <section class="curated-grid">${curatedHtml}</section>

      ${
        tfaHtml || mostreadHtml
          ? `
        <div class="section-header">
          <h2>${escapeHtml(t('dailyDiscovery'))}</h2>
          <span class="section-meta">${escapeHtml(feedDateLabel)}</span>
        </div>
        <section class="discover-grid">${tfaHtml}${mostreadHtml}</section>`
          : ''
      }

      ${eventsHtml}
    </div>
  `;

  $app.querySelectorAll('[data-open-wiki]').forEach((el) => {
    const open = () => navigate(articleHash(lang, el.dataset.openWiki));
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });

  document.getElementById('heroSearch')?.addEventListener('click', openSearch);

  const potdCard = document.getElementById('potdCard');
  if (potdCard && potd) {
    const open = () =>
      openLightbox(
        [{ src: potd.image?.source || potd.thumbnail?.source, caption: potd.description?.text || '' }],
        0
      );
    potdCard.addEventListener('click', open);
    potdCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  }
}

/* ===== Parsed article cache (cleaning a 1MB Parsoid document is expensive) ===== */
const parsedCache = new Map();
function getParsed(lang, data, title) {
  const key = `${lang}${lang === 'zh' ? state.variant : ''}:${data.summary?.titles?.canonical || title}:${data.source}`;
  if (parsedCache.has(key)) return parsedCache.get(key);
  const cleaned = cleanWikipediaHtml(data.html, lang, data.summary);
  parsedCache.set(key, cleaned);
  if (parsedCache.size > 8) parsedCache.delete(parsedCache.keys().next().value);
  return cleaned;
}

/* ===== Article Reader View ===== */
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
                  if (r.kind === 'subhead') return `<div class="infobox-subhead">${escapeHtml(r.title)}</div>`;
                  if (r.kind === 'note') return `<div class="infobox-subnote">${r.html}</div>`;
                  return `
                    <div class="infobox-row is-sub">
                      <dt class="infobox-label">${escapeHtml(r.label)}</dt>
                      <dd class="infobox-value">${r.html}</dd>
                    </div>`;
                })
                .join('')}
            </div>
          </details>`;
      }
      return `
        <div class="infobox-row">
          <dt class="infobox-label">${escapeHtml(item.label)}</dt>
          <dd class="infobox-value">${item.html}</dd>
        </div>`;
    })
    .join('');
}

function buildInfoboxPanels(infoboxes, heroImgUrl, displayTitle, isDisambig) {
  if (infoboxes.length === 0) {
    return `
      <div class="infobox-panel">
        <div class="infobox-cover js-hero" title="${escapeHtml(t('enlarge'))}">
          <img src="${escapeHtml(heroImgUrl)}" alt="${escapeHtml(displayTitle)}" />
        </div>
      </div>`;
  }
  return infoboxes
    .map(
      (box, idx) => `
      <div class="infobox-panel">
        ${
          idx === 0 && heroImgUrl && !isDisambig
            ? `<div class="infobox-cover js-hero" title="${escapeHtml(t('enlarge'))}"><img src="${escapeHtml(heroImgUrl)}" alt="${escapeHtml(displayTitle)}" /></div>`
            : ''
        }
        <div class="infobox-panel-header">
          <div class="infobox-title-block">
            <div class="infobox-panel-title">${escapeHtml(box.title)}</div>
            ${(box.subtitles || []).map((s) => `<div class="infobox-panel-subtitle">${escapeHtml(s)}</div>`).join('')}
          </div>
          <span class="infobox-count">${escapeHtml(t('facts', { n: box.fieldCount }))}</span>
        </div>
        <dl class="infobox-dl">${renderInfoboxItems(box.items)}</dl>
      </div>`
    )
    .join('');
}

/** Compact in-flow facts card for narrow screens (replaces the sticky right column). */
function buildCompactInfobox(infoboxes, heroImgUrl, displayTitle, isDisambig) {
  if (!heroImgUrl && infoboxes.length === 0) return '';
  const first = infoboxes[0];
  const total = infoboxes.reduce((n, b) => n + b.fieldCount, 0);
  const preview = first ? first.items.filter((i) => i.kind === 'field').slice(0, 5) : [];
  const showHero = heroImgUrl && !isDisambig;
  return `
    <section class="infobox-mobile" aria-label="${escapeHtml(t('quickFacts'))}">
      ${
        showHero
          ? `<div class="im-cover js-hero" title="${escapeHtml(t('enlarge'))}"><img src="${escapeHtml(heroImgUrl)}" alt="${escapeHtml(displayTitle)}" loading="lazy" /></div>`
          : ''
      }
      ${
        first
          ? `
        <div class="im-title">${escapeHtml(first.title)}</div>
        ${preview.length ? `<dl class="infobox-dl">${renderInfoboxItems(preview)}</dl>` : ''}
        ${
          total > preview.length
            ? `<details class="im-more"><summary>${escapeHtml(t('allFacts', { n: total }))}</summary>
                <div class="im-more-body">${infoboxes
                  .map((b) => `<dl class="infobox-dl">${renderInfoboxItems(b.items)}</dl>`)
                  .join('')}</div></details>`
            : ''
        }`
          : ''
      }
    </section>`;
}

async function renderArticleView(lang, title, token) {
  document.title = `${title.replace(/_/g, ' ')} — Folio`;
  $app.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>${escapeHtml(t('loadingArticle', { title: title.replace(/_/g, ' ') }))}</p></div>`;

  try {
    const data = await getArticle(lang, title);
    if (token !== renderToken) return;
    const { summary, source } = data;
    const cleaned = getParsed(lang, data, title);
    const isZh = lang === 'zh';
    const isDisambig = summary.type === 'disambiguation';
    const displayTitle = summary.titles?.normalized || summary.title || title;
    const wikiUrl =
      summary.content_urls?.desktop?.page ||
      `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`;
    const canonicalKey = summary.titles?.canonical || title;

    document.title = `${displayTitle} — Folio`;
    state.gallery = cleaned.gallery;
    state.tocItems = cleaned.toc;
    state.currentArticle = { lang, key: canonicalKey, url: wikiUrl };
    recordRecentArticle({
      lang,
      key: canonicalKey,
      title: displayTitle,
      description: summary.description || '',
      thumbnail: summary.thumbnail?.source || null,
    });

    const tocHtml = cleaned.toc.length
      ? `
        <details class="toc-aside" id="tocDetails" open>
          <summary class="toc-heading">
            <span class="toc-heading-label">${escapeHtml(t('toc'))}</span>
            <span class="toc-current" id="tocCurrent"></span>
            <span class="toc-chevron" aria-hidden="true"></span>
          </summary>
          <ul class="toc-list">
            ${cleaned.toc
              .map(
                (item) => `
              <li>
                <a class="toc-link level-${item.level}" href="#${escapeHtml(item.id)}" data-toc-id="${escapeHtml(item.id)}">${escapeHtml(item.text)}</a>
              </li>`
              )
              .join('')}
          </ul>
        </details>`
      : '<div></div>';

    const heroImgUrl = summary.thumbnail?.source || summary.originalimage?.source;
    const infoboxes = cleaned.infoboxes || [];
    const showRightAside = infoboxes.length > 0 || (heroImgUrl && !isDisambig);

    const infoboxAsideHtml = showRightAside
      ? `<aside class="infobox-aside" id="infoboxAside" aria-label="${escapeHtml(t('quickFacts'))}">${buildInfoboxPanels(infoboxes, heroImgUrl, displayTitle, isDisambig)}</aside>`
      : '';
    const compactInfoboxHtml = showRightAside ? buildCompactInfobox(infoboxes, heroImgUrl, displayTitle, isDisambig) : '';

    const noticesHtml = cleaned.notices?.length
      ? `<details class="wiki-notice-box">
           <summary>${escapeHtml(t('noticesTitle', { n: cleaned.notices.length }))}</summary>
           <ul>${cleaned.notices.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>
         </details>`
      : '';

    const geoHtml = cleaned.geo
      ? `<span class="sep">·</span><a href="https://www.openstreetmap.org/?mlat=${cleaned.geo.lat}&mlon=${cleaned.geo.lon}#map=11/${cleaned.geo.lat}/${cleaned.geo.lon}" target="_blank" rel="noopener">${escapeHtml(t('viewMap'))}</a>`
      : '';

    $app.innerHTML = `
      <div class="reader-layout ${showRightAside ? 'has-infobox' : ''}" id="readerLayout" data-rlang="${lang}">
        ${tocHtml}
        <article class="article-column" id="articleColumn">
          <header class="article-masthead">
            <div class="masthead-eyebrow">
              ${source === 'snapshot' ? `<span class="badge">${escapeHtml(t('sourceSnapshot'))}</span>` : ''}
              ${isDisambig ? `<span class="badge disambig">${escapeHtml(t('disambig'))}</span>` : ''}
              <span>${escapeHtml(t('minutes', { n: cleaned.readMinutes }))}</span>
              <span class="sep">·</span>
              <a href="${escapeHtml(wikiUrl)}" target="_blank" rel="noopener">${escapeHtml(t('wikipediaSite'))}</a>
              <span class="sep">·</span>
              <a href="${escapeHtml(wikiUrl)}?action=history" target="_blank" rel="noopener">${escapeHtml(t('history'))}</a>
              ${geoHtml}
            </div>
            <h1 class="article-title">${escapeHtml(displayTitle)}</h1>
            ${summary.description ? `<p class="article-desc">${escapeHtml(summary.description)}</p>` : ''}
          </header>
          ${noticesHtml}
          ${compactInfoboxHtml}
          <div class="wiki-prose" id="wikiProse">${cleaned.html}</div>
        </article>
        ${infoboxAsideHtml}
      </div>
    `;

    // Cover / hero images -> lightbox
    $app.querySelectorAll('.js-hero').forEach((el) =>
      el.addEventListener('click', () => openLightbox(state.gallery, 0))
    );

    bindToc(cleaned.toc);

    // Delegated clicks across prose + infobox
    const readerRoot = document.getElementById('readerLayout');
    readerRoot.addEventListener('click', (e) => {
      const red = e.target.closest('a[data-redlink]');
      if (red) {
        e.preventDefault();
        showToast(t('redlink'));
        return;
      }

      const anchor = e.target.closest('a[data-scroll-target]');
      if (anchor) {
        e.preventDefault();
        const target = document.getElementById(anchor.dataset.scrollTarget);
        if (target) {
          let d = target.closest('details');
          while (d) {
            d.open = true;
            d = d.parentElement?.closest('details');
          }
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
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
      }
    });

    bindHoverPreviews(readerRoot);
    const proseEl = document.getElementById('wikiProse');
    initCollapsibleTables(proseEl, isZh);
    initSortableTables(proseEl);
    bindReferencePopovers(readerRoot, isZh);
    enhanceAllDetails(readerRoot);
    updateActiveToc();
  } catch (err) {
    if (token !== renderToken) return;
    renderError(err, { lang, title, retry: () => renderRoute() });
  }
}

/* ===== Table of contents (collapsible on small screens, scroll-spy everywhere) ===== */
const tocMq = window.matchMedia('(min-width: 961px)');

function bindToc(toc) {
  const details = document.getElementById('tocDetails');
  if (!details) return;
  const summary = details.querySelector('summary');
  const sync = () => {
    if (!details.isConnected) {
      tocMq.removeEventListener('change', sync);
      return;
    }
    details.open = tocMq.matches;
  };
  sync();
  tocMq.addEventListener('change', sync);
  summary.addEventListener('click', (e) => {
    e.preventDefault();
    if (tocMq.matches) return;
    const isOpen = details.open && !details.classList.contains('is-closing');
    setDetailsOpen(details, !isOpen, { isOverlayDrawer: true });
  });

  const links = Array.from($app.querySelectorAll('.toc-link'));
  links.forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      suppressHoverUntil = Date.now() + 650;
      hideHoverCard(true);
      hideRefPopover(true);
      const target = document.getElementById(link.dataset.tocId);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (!tocMq.matches) setDetailsOpen(details, false, { isOverlayDrawer: true });
    });
  });
  state.headingEls = toc.map((item) => document.getElementById(item.id)).filter(Boolean);
  activeTocId = null;
}

let activeTocId = null;
function updateActiveToc() {
  if (!state.headingEls.length) return;
  const offset = window.innerWidth <= 960 ? 120 : 96;
  let active = state.headingEls[0];
  for (const el of state.headingEls) {
    if (el.getBoundingClientRect().top - offset <= 0) active = el;
    else break;
  }
  if (!active || active.id === activeTocId) return;
  activeTocId = active.id;
  document.querySelectorAll('.toc-link').forEach((l) => l.classList.toggle('active', l.dataset.tocId === active.id));
  const cur = document.getElementById('tocCurrent');
  if (cur) cur.textContent = active.textContent.trim();
  // keep active link in view inside the sticky TOC
  const activeLink = document.querySelector('.toc-link.active');
  const list = activeLink?.closest('.toc-aside');
  if (list && tocMq.matches && activeLink) {
    const r = activeLink.getBoundingClientRect();
    const lr = list.getBoundingClientRect();
    if (r.top < lr.top + 30 || r.bottom > lr.bottom - 30) activeLink.scrollIntoView({ block: 'center' });
  }
}

/* ===== Resume reading ===== */
function maybeOfferResume() {
  const art = state.currentArticle;
  if (!art) return;
  const rec = readRecent().find((x) => x.lang === art.lang && x.key === art.key);
  if (!rec || !(rec.pct > 5 && rec.pct < 96) || !rec.y) return;
  const col = document.getElementById('articleColumn');
  if (!col) return;
  const banner = document.createElement('div');
  banner.className = 'resume-banner';
  banner.innerHTML = `
    <span>${escapeHtml(t('resumeBanner', { pct: Math.round(rec.pct) }))}</span>
    <button type="button" class="btn small primary" data-act="go">${escapeHtml(t('resumeBtn'))}</button>
    <button type="button" class="btn small ghost" data-act="dismiss">${escapeHtml(t('resumeDismiss'))}</button>`;
  col.insertBefore(banner, col.querySelector('.article-masthead').nextSibling);
  const dismiss = () => collapseAndRemove(banner);
  banner.addEventListener('click', (e) => {
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'go') {
      window.scrollTo({ top: rec.y, behavior: 'smooth' });
      dismiss();
    } else if (act === 'dismiss') {
      dismiss();
    }
  });
  setTimeout(dismiss, 12000);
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
    const wrap = table.closest('.table-scroll') || table;
    let tableAnim = null;

    const updateBtn = () => {
      const label = collapsed ? (isZh ? '展开' : 'Show') : (isZh ? '收起' : 'Hide');
      btn.innerHTML = `<span>${label}</span><span class="collapse-chevron" aria-hidden="true"></span>`;
      btn.classList.toggle('is-open', !collapsed);
      btn.setAttribute('aria-expanded', String(!collapsed));
    };

    // Initial state without animation
    bodyRows.forEach((tr) => {
      tr.style.display = collapsed ? 'none' : '';
    });
    updateBtn();

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      collapsed = !collapsed;
      updateBtn();

      if (prefersReducedMotion() || typeof wrap.animate !== 'function') {
        bodyRows.forEach((tr) => {
          tr.style.display = collapsed ? 'none' : '';
        });
        return;
      }

      if (tableAnim) {
        try { tableAnim.cancel(); } catch { /* ignore */ }
      }

      if (!collapsed) {
        const startH = wrap.offsetHeight;
        bodyRows.forEach((tr) => {
          tr.style.display = '';
        });
        const endH = wrap.offsetHeight;
        const delta = Math.abs(endH - startH);
        if (delta > 2) {
          wrap.style.overflow = 'hidden';
          const duration = Math.min(440, Math.max(240, Math.round(Math.sqrt(delta) * 18)));
          tableAnim = wrap.animate(
            [{ height: `${startH}px` }, { height: `${endH}px` }],
            { duration, easing: EASE.outExpo }
          );
          bodyRows.slice(0, 24).forEach((tr, idx) => {
            tr.animate(
              [{ opacity: 0 }, { opacity: 1 }],
              { duration: 240, delay: Math.min(idx * 10, 120), easing: EASE.outQuint, fill: 'backwards' }
            );
          });
          tableAnim.onfinish = () => {
            wrap.style.overflow = '';
            tableAnim = null;
          };
          tableAnim.oncancel = () => {
            wrap.style.overflow = '';
          };
        }
      } else {
        const startH = wrap.offsetHeight;
        const cs = getComputedStyle(table);
        const borderY = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        const endH = headerRow.offsetHeight + borderY + 2;
        const delta = Math.abs(startH - endH);
        const duration = Math.min(340, Math.max(200, Math.round(Math.sqrt(Math.max(1, delta)) * 15)));
        wrap.style.overflow = 'hidden';
        tableAnim = wrap.animate(
          [{ height: `${startH}px` }, { height: `${endH}px` }],
          { duration, easing: EASE.outQuint }
        );
        tableAnim.onfinish = () => {
          bodyRows.forEach((tr) => {
            tr.style.display = 'none';
          });
          wrap.style.overflow = '';
          tableAnim = null;
        };
        tableAnim.oncancel = () => {
          wrap.style.overflow = '';
        };
      }
    });

    headerCell.appendChild(btn);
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
      th.tabIndex = 0;
      th.setAttribute('role', 'button');
      const ind = document.createElement('span');
      ind.className = 'sort-indicator';
      ind.textContent = '↕';
      th.appendChild(ind);

      let dir = 0; // 1 asc, -1 desc
      const doSort = () => {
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
          return va.str.localeCompare(vb.str, state.lang === 'zh' ? 'zh-CN' : 'en') * dir;
        });
        sorted.forEach((r, idx) => {
          tbody.appendChild(r);
          if (!prefersReducedMotion() && idx < 24 && typeof r.animate === 'function') {
            r.animate(
              [
                { opacity: 0.45, transform: 'translateY(4px)' },
                { opacity: 1, transform: 'translateY(0)' },
              ],
              { duration: 220, delay: idx * 8, easing: EASE.outQuint, fill: 'backwards' }
            );
          }
        });
      };
      th.addEventListener('click', doSort);
      th.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          doSort();
        }
      });
    });
  });
}

/* ===== Footnote Reference Popover (Safe Hover + Click + Copy citation) ===== */
let refOpenTimer = null;
let refCloseTimer = null;
let isOverRefPopover = false;
let suppressHoverUntil = 0;

function hideRefPopover(immediate = false) {
  clearTimeout(refOpenTimer);
  clearTimeout(refCloseTimer);
  const doClose = (now) => {
    isOverRefPopover = false;
    const above = $refPopover.dataset.placement === 'above';
    closeOverlay($refPopover, {
      immediate: now,
      to: { opacity: 0, transform: above ? 'translateY(5px) scale(0.97)' : 'translateY(-5px) scale(0.97)' },
      duration: 165,
    });
  };
  if (immediate) {
    doClose(true);
  } else {
    refCloseTimer = setTimeout(() => {
      if (!isOverRefPopover) doClose(false);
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

function showRefPopover(anchor) {
  const targetId = anchor.dataset.refTarget;
  if (!targetId) return;
  const noteEl = document.getElementById(targetId);
  if (!noteEl) return;

  hideHoverCard(true);
  clearTimeout(refCloseTimer);
  const label = anchor.textContent.trim();
  const refTextEl = noteEl.querySelector('.mw-reference-text, .reference-text');
  const bodyHtml = refTextEl ? refTextEl.innerHTML : noteEl.innerHTML;
  const plain = (refTextEl || noteEl).textContent.replace(/\s+/g, ' ').trim();

  $refPopover.innerHTML = `
    <div class="ref-popover-head">
      <span>${escapeHtml(t('refTitle'))} ${escapeHtml(label)}</span>
      <button type="button" class="ref-copy" id="refCopyBtn">${escapeHtml(t('refCopy'))}</button>
    </div>
    <div class="ref-popover-body">${bodyHtml}</div>
    <div class="ref-popover-foot">
      <a href="#" id="refJumpBottom">${escapeHtml(t('refJump'))}</a>
    </div>
  `;
  const wasOpen = !$refPopover.classList.contains('hidden') && $refPopover.dataset.animState === 'open';
  $refPopover.classList.remove('hidden');
  if (!wasOpen) $refPopover.dataset.animState = 'measuring';

  const rect = anchor.getBoundingClientRect();
  const popW = $refPopover.offsetWidth || 390;
  const popH = $refPopover.offsetHeight || 160;
  let left = rect.left + rect.width / 2 - popW / 2;
  if (left + popW > window.innerWidth - 16) left = window.innerWidth - popW - 16;
  if (left < 16) left = 16;
  let top = rect.bottom + 8;
  let placedAbove = false;
  if (top + popH > window.innerHeight - 16) {
    top = rect.top - popH - 8;
    placedAbove = true;
  }
  if (top < 16) top = 16;

  $refPopover.dataset.placement = placedAbove ? 'above' : 'below';
  $refPopover.style.left = `${left}px`;
  $refPopover.style.top = `${top}px`;
  openOverlay($refPopover, {
    from: { opacity: 0, transform: placedAbove ? 'translateY(7px) scale(0.96)' : 'translateY(-7px) scale(0.96)' },
    to: { opacity: 1, transform: 'translateY(0) scale(1)' },
    duration: 230,
  });

  document.getElementById('refJumpBottom').addEventListener('click', (e) => {
    e.preventDefault();
    hideRefPopover(true);
    noteEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  document.getElementById('refCopyBtn').addEventListener('click', async () => {
    const url = state.currentArticle?.url ? ` — ${state.currentArticle.url}` : '';
    const ok = await copyText(`${plain}${url}`);
    showToast(ok ? t('refCopied') : t('copyFail'));
  });
}

function bindReferencePopovers(container) {
  if (!container) return;
  container.addEventListener('click', (e) => {
    const refLink = e.target.closest('a.wiki-ref-link');
    if (!refLink) return;
    e.preventDefault();
    showRefPopover(refLink);
  });
  container.addEventListener('mouseover', (e) => {
    if (!canHover.matches || Date.now() < suppressHoverUntil) return;
    const refLink = e.target.closest('a.wiki-ref-link');
    if (!refLink) return;
    clearTimeout(refOpenTimer);
    clearTimeout(refCloseTimer);
    refOpenTimer = setTimeout(() => {
      if (Date.now() < suppressHoverUntil) return;
      showRefPopover(refLink);
    }, 180);
  });
  container.addEventListener('mouseout', (e) => {
    const refLink = e.target.closest('a.wiki-ref-link');
    if (!refLink) return;
    clearTimeout(refOpenTimer);
    const next = e.relatedTarget;
    if (next && ($refPopover.contains(next) || refLink.contains(next))) return;
    hideRefPopover(false);
  });
}

/* ===== Full Search View ===== */
async function renderSearchView(lang, query, token) {
  document.title = `${t('searchResultsFor', { q: query })} — Folio`;
  $app.innerHTML = `<div class="loading-shell"><div class="spinner"></div><p>${escapeHtml(t('loadingSearch', { title: query }))}</p></div>`;
  try {
    const results = await searchPages(lang, query);
    if (token !== renderToken) return;
    $app.innerHTML = `
      <div class="search-page">
        <h1>${escapeHtml(t('searchResultsFor', { q: query }))}</h1>
        ${
          results.length === 0
            ? `<p class="muted">${escapeHtml(t('noResults'))}</p>`
            : results
                .map(
                  (r) => `
              <a class="search-result-card" href="${articleHash(lang, r.key)}">
                ${r.thumbnail ? `<img class="search-result-thumb" src="${escapeHtml(r.thumbnail)}" alt="" loading="lazy" />` : ''}
                <div>
                  <div class="search-result-title">${escapeHtml(r.title)}</div>
                  <div class="search-result-snippet">${r.excerpt || escapeHtml(r.description)}</div>
                </div>
              </a>`
                )
                .join('')
        }
      </div>
    `;
  } catch (err) {
    if (token !== renderToken) return;
    renderError(err, { lang, retry: () => renderRoute() });
  }
}

/* ===== Safe Hover Preview Card (desktop hover + touch long-press) ===== */
const canHover = window.matchMedia('(hover: hover) and (pointer: fine)');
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
      doCloseHoverCard(false);
    }
  }, delay);
}

function doCloseHoverCard(immediate = false) {
  cancelCloseHover();
  activeHoverAnchor = null;
  isPointerOverCard = false;
  const above = $hoverCard.dataset.placement === 'above';
  closeOverlay($hoverCard, {
    immediate,
    to: { opacity: 0, transform: above ? 'translateY(5px) scale(0.97)' : 'translateY(-5px) scale(0.97)' },
    duration: 165,
  });
}

function hideHoverCard(immediate = false) {
  clearTimeout(openHoverTimer);
  if (immediate) {
    doCloseHoverCard(true);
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
  const cardW = Math.min(360, window.innerWidth - 32);
  const cardH = $hoverCard.offsetHeight || 240;
  const gap = 8;

  let left = rect.left + rect.width / 2 - cardW / 2;
  if (left + cardW > window.innerWidth - 16) left = window.innerWidth - cardW - 16;
  if (left < 16) left = 16;

  let top = rect.bottom + gap;
  let placedAbove = false;
  if (top + cardH > window.innerHeight - 16) {
    top = rect.top - cardH - gap;
    placedAbove = true;
  }
  if (top < 16) top = 16;

  $hoverCard.dataset.placement = placedAbove ? 'above' : 'below';
  $hoverCard.style.left = `${left}px`;
  $hoverCard.style.top = `${top}px`;
  return placedAbove;
}

async function showHoverFor(a) {
  const title = a.dataset.wikiTitle;
  const lang = a.dataset.wikiLang || state.lang;
  const isZh = lang === 'zh';
  const initialHash = articleHash(lang, title);

  hideRefPopover(true);
  const wasOpen = !$hoverCard.classList.contains('hidden') && $hoverCard.dataset.animState === 'open';
  $hoverCard.classList.toggle('is-gliding', wasOpen);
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
  if (!wasOpen) $hoverCard.dataset.animState = 'measuring';
  const placedAbove = positionHoverCard(a);
  openOverlay($hoverCard, {
    from: { opacity: 0, transform: placedAbove ? 'translateY(7px) scale(0.96)' : 'translateY(-7px) scale(0.96)' },
    to: { opacity: 1, transform: 'translateY(0) scale(1)' },
    duration: 235,
  });

  const summary = await getSummary(lang, title);
  if (!summary || activeHoverAnchor !== a) return;

  const canonical = summary.titles?.canonical || title;
  const targetHash = articleHash(lang, canonical, a.dataset.wikiHash || '');

  $hoverCard.innerHTML = `
    <div class="hover-card-inner hover-card-loaded">
      ${summary.thumbnail?.source ? `<img class="hover-card-img" src="${escapeHtml(summary.thumbnail.source)}" alt="" />` : ''}
      <div class="hover-card-body">
        <a class="hover-card-title" href="${targetHash}">${escapeHtml(summary.title || title)}</a>
        <p class="hover-card-extract">${escapeHtml(summary.extract || summary.description || '')}</p>
        <div class="hover-card-footer">
          <span>${escapeHtml(summary.description || t('wikiArticle', {}, isZh ? 'zh' : 'en'))}</span>
          <a href="${targetHash}">${escapeHtml(t('hoverRead', {}, isZh ? 'zh' : 'en'))}</a>
        </div>
      </div>
    </div>
  `;
  positionHoverCard(a);
}

function bindHoverPreviews(container) {
  container.addEventListener('mouseover', (e) => {
    if (!canHover.matches || Date.now() < suppressHoverUntil) return;
    const a = e.target.closest('a[data-wiki-title]');
    if (!a) return;

    cancelCloseHover();
    if (a === activeHoverAnchor && !$hoverCard.classList.contains('hidden')) return;

    activeHoverAnchor = a;
    clearTimeout(openHoverTimer);
    // short intent delay: scanning across text shouldn't flash cards
    openHoverTimer = setTimeout(() => showHoverFor(a), 200);
  });

  container.addEventListener('mouseout', (e) => {
    const a = e.target.closest('a[data-wiki-title]');
    if (!a) return;
    const next = e.relatedTarget;
    if (next && (a.contains(next) || $hoverCard.contains(next))) return;
    if (a === activeHoverAnchor) {
      scheduleCloseHover(260);
    }
  });

  // Touch: long-press a link to preview instead of navigating
  let lpTimer = null;
  let lpFired = false;
  container.addEventListener(
    'touchstart',
    (e) => {
      const a = e.target.closest('a[data-wiki-title]');
      if (!a) return;
      lpFired = false;
      clearTimeout(lpTimer);
      lpTimer = setTimeout(() => {
        lpFired = true;
        activeHoverAnchor = a;
        navigator.vibrate?.(8);
        showHoverFor(a);
      }, 420);
    },
    { passive: true }
  );
  ['touchend', 'touchmove', 'touchcancel'].forEach((ev) =>
    container.addEventListener(ev, () => clearTimeout(lpTimer), { passive: true })
  );
  container.addEventListener(
    'click',
    (e) => {
      if (!lpFired) return;
      const a = e.target.closest('a[data-wiki-title]');
      if (a) {
        e.preventDefault();
        e.stopPropagation();
      }
      lpFired = false;
    },
    true
  );
  container.addEventListener('contextmenu', (e) => {
    if (!canHover.matches && e.target.closest('a[data-wiki-title]')) e.preventDefault();
  });
}

/* ===== Media Lightbox (keyboard, swipe, tap-to-zoom, focus management) ===== */
let lbReturnFocus = null;
let lbZoomed = false;
const $lbClose = document.getElementById('lightboxClose');
const $lbPrev = document.getElementById('lightboxPrev');
const $lbNext = document.getElementById('lightboxNext');

const $lbStage = document.getElementById('lightboxStage');

function isLightboxOpen() {
  return !$lightbox.classList.contains('hidden') && $lightbox.dataset.animState !== 'closing';
}

function openLightbox(items, index = 0) {
  if (!items || !items.length) return;
  state.gallery = items;
  state.galleryIndex = Math.max(0, Math.min(index, items.length - 1));
  lbReturnFocus = document.activeElement;
  updateLightboxView();
  document.documentElement.classList.add('lb-open');
  openOverlay($lightbox, {
    from: { opacity: 0 },
    to: { opacity: 1 },
    duration: 260,
    easing: EASE.outQuint,
  });
  if ($lbStage && !prefersReducedMotion() && typeof $lbStage.animate === 'function') {
    $lbStage.animate(
      [
        { opacity: 0, transform: 'translateY(12px) scale(0.93)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ],
      { duration: 320, easing: EASE.outExpo }
    );
  }
  $lbClose.focus();
}

function openLightboxBySrc(src, caption) {
  const idx = state.gallery.findIndex((g) => g.src === src);
  if (idx >= 0) {
    openLightbox(state.gallery, idx);
  } else {
    openLightbox([{ src, caption: caption || '' }], 0);
  }
}

function setLbZoom(on, e) {
  lbZoomed = on;
  $lightbox.classList.toggle('zoomed', on);
  if (on && e) {
    const r = $lightboxImg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100;
    const y = ((e.clientY - r.top) / r.height) * 100;
    $lightboxImg.style.transformOrigin = `${x}% ${y}%`;
  }
}

function updateLightboxView() {
  const item = state.gallery[state.galleryIndex];
  if (!item) return;
  setLbZoom(false);
  $lightboxImg.onerror = () => {
    if (item.fallback && $lightboxImg.src !== item.fallback) $lightboxImg.src = item.fallback;
  };
  $lightboxImg.src = item.src;
  $lightboxCaption.textContent = item.caption || '';
  if (item.page) {
    $lightboxFile.href = item.page;
    $lightboxFile.classList.remove('hidden');
  } else {
    $lightboxFile.classList.add('hidden');
  }
  const multi = state.gallery.length > 1;
  $lbPrev.classList.toggle('hidden', !multi);
  $lbNext.classList.toggle('hidden', !multi);
}

function lightboxStep(delta) {
  if (state.gallery.length < 2) return;
  state.galleryIndex = (state.galleryIndex + delta + state.gallery.length) % state.gallery.length;
  updateLightboxView();
  if (!prefersReducedMotion() && typeof $lightboxImg.animate === 'function') {
    const offset = delta > 0 ? 28 : -28;
    $lightboxImg.animate(
      [
        { opacity: 0.25, transform: `translateX(${offset}px) scale(0.98)` },
        { opacity: 1, transform: 'translateX(0) scale(1)' },
      ],
      { duration: 280, easing: EASE.outExpo }
    );
  }
}

function closeLightbox() {
  document.documentElement.classList.remove('lb-open');
  setLbZoom(false);
  if ($lbStage && !prefersReducedMotion() && typeof $lbStage.animate === 'function') {
    $lbStage.animate(
      [
        { opacity: 1, transform: 'translateY(0) scale(1)' },
        { opacity: 0, transform: 'translateY(8px) scale(0.94)' },
      ],
      { duration: 190, easing: EASE.exitSoft }
    );
  }
  closeOverlay($lightbox, {
    from: { opacity: 1 },
    to: { opacity: 0 },
    duration: 195,
    onClosed: () => {
      $lightboxImg.src = '';
    },
  });
  lbReturnFocus?.focus?.();
}

$lbClose.addEventListener('click', closeLightbox);
$lbPrev.addEventListener('click', () => lightboxStep(-1));
$lbNext.addEventListener('click', () => lightboxStep(1));
$lightbox.addEventListener('click', (e) => {
  if (e.target === $lightbox || e.target.id === 'lightboxStage') closeLightbox();
});
$lightboxImg.addEventListener('click', (e) => {
  e.stopPropagation();
  setLbZoom(!lbZoomed, e);
});

let swipe = null;
$lightbox.addEventListener(
  'touchstart',
  (e) => {
    if (e.touches.length !== 1) {
      swipe = null;
      return;
    }
    swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  },
  { passive: true }
);
$lightbox.addEventListener(
  'touchend',
  (e) => {
    if (!swipe || lbZoomed) return;
    const t0 = e.changedTouches[0];
    const dx = t0.clientX - swipe.x;
    const dy = t0.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) lightboxStep(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) closeLightbox();
  },
  { passive: true }
);

/* ===== Recent Reading History + per-article progress ===== */
function readRecent() {
  try {
    return JSON.parse(store.get('folio_recent', '[]'));
  } catch {
    return [];
  }
}

function getRecentArticles(lang, limit = 5) {
  return readRecent()
    .filter((x) => x.lang === lang)
    .slice(0, limit);
}

function recordRecentArticle(entry) {
  const all = readRecent();
  const prev = all.find((x) => x.lang === entry.lang && x.key === entry.key);
  const filtered = all.filter((x) => !(x.lang === entry.lang && x.key === entry.key));
  filtered.unshift({ ...entry, pct: prev?.pct || 0, y: prev?.y || 0, ts: Date.now() });
  store.set('folio_recent', JSON.stringify(filtered.slice(0, 12)));
}

let progressTimer = null;
function saveProgressSoon(pct, y) {
  const art = state.currentArticle;
  if (!art || y < 120) return; // don't overwrite saved progress while landing at the top
  clearTimeout(progressTimer);
  progressTimer = setTimeout(() => {
    const all = readRecent();
    const rec = all.find((x) => x.lang === art.lang && x.key === art.key);
    if (!rec) return;
    rec.pct = pct;
    rec.y = Math.round(y);
    store.set('folio_recent', JSON.stringify(all));
  }, 600);
}

/* ===== Global Search Autocomplete ===== */
let searchDebounce = null;
let searchAbortController = null;
let activeSearchIdx = -1;

function setDropdownVisible(visible, immediate = false) {
  if (visible) {
    openOverlay($searchDropdown, {
      from: { opacity: 0, transform: 'translateY(-6px) scale(0.985)' },
      to: { opacity: 1, transform: 'translateY(0) scale(1)' },
      duration: 230,
    });
  } else {
    closeOverlay($searchDropdown, {
      immediate,
      to: { opacity: 0, transform: 'translateY(-5px) scale(0.99)' },
      duration: 155,
    });
  }
  $searchInput.setAttribute('aria-expanded', String(visible));
  if (!visible) $searchInput.removeAttribute('aria-activedescendant');
}

function renderSearchDropdownItems(items, { sectionTitle = '', loading = false, query = '' } = {}) {
  activeSearchIdx = -1;
  $searchInput.removeAttribute('aria-activedescendant');

  let html = '';
  if (sectionTitle) {
    html += `<div class="search-section-label">${escapeHtml(sectionTitle)}</div>`;
  }

  html += items
    .map(
      (h, i) => `
      <a class="search-item" role="option" id="sopt-${i}" href="${articleHash(state.lang, h.key)}" data-key="${escapeHtml(h.key)}">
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
            ? `<span class="search-item-tag recent">${escapeHtml(t('tagRecent'))}</span>`
            : h.isLocal
            ? `<span class="search-item-tag">${escapeHtml(t('tagLocal'))}</span>`
            : ''
        }
      </a>`
    )
    .join('');

  if (loading) {
    html += `
      <div class="search-loading-row">
        <span class="search-mini-spinner"></span>
        <span>${escapeHtml(t('searchLive', { q: query }))}</span>
      </div>`;
  }

  if (query && !loading) {
    html += `
      <a class="search-item fullsearch" role="option" id="sopt-full" href="${searchHash(state.lang, query)}" data-fullsearch="${escapeHtml(query)}">
        <div class="search-item-body">
          <div class="search-item-desc">${escapeHtml(items.length ? t('searchFullAlways', { q: query }) : t('searchFull', { q: query }))}</div>
        </div>
      </a>`;
  }

  $searchDropdown.innerHTML = html;
  setDropdownVisible(Boolean(html));
}

async function openIdleSearchSuggestions() {
  await loadLocalIndex().catch(() => {});
  const lang = state.lang;
  const recents = getRecentArticles(lang).map((r) => ({ ...r, isRecent: true }));
  const locals = getLocalMatchesSync(lang, '');
  const seen = new Set(recents.map((r) => r.key));
  const merged = [...recents, ...locals.filter((l) => !seen.has(l.key))].slice(0, 6);

  if (merged.length > 0) {
    renderSearchDropdownItems(merged, {
      sectionTitle: recents.length ? t('recentAndCurated') : t('curatedArticles'),
    });
  }
}

function updateActiveSearchItem() {
  const rows = Array.from($searchDropdown.querySelectorAll('.search-item'));
  rows.forEach((row, i) => row.classList.toggle('active', i === activeSearchIdx));
  const row = rows[activeSearchIdx];
  if (row) {
    $searchInput.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }
}

function openSearch() {
  if (window.matchMedia('(max-width: 640px)').matches) $topbar.classList.add('search-open');
  $searchInput.focus();
}

$searchInput.addEventListener('focus', () => {
  if (!$searchInput.value.trim()) {
    openIdleSearchSuggestions();
  } else if ($searchDropdown.innerHTML.trim()) {
    setDropdownVisible(true);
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
  const cached = getCachedSearchSync(lang, q);
  if (cached) {
    renderSearchDropdownItems(cached, { query: q });
    return;
  }

  const recentHits = getRecentArticles(lang, 12)
    .filter((r) => r.title.toLowerCase().includes(q.toLowerCase()))
    .map((r) => ({ ...r, isRecent: true }));
  const localHits = getLocalMatchesSync(lang, q);
  const seen = new Set(recentHits.map((r) => r.key));
  const instantHits = [...recentHits, ...localHits.filter((l) => !seen.has(l.key))];

  renderSearchDropdownItems(instantHits, { loading: true, query: q });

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
  if (e.metaKey || e.ctrlKey || e.shiftKey) return; // let the browser open a new tab
  e.preventDefault();
  setDropdownVisible(false);
  $searchInput.value = '';
  $searchInput.blur();
  $topbar.classList.remove('search-open');
  const key = item.dataset.key;
  const fullQ = item.dataset.fullsearch;
  if (key) navigate(articleHash(state.lang, key));
  else if (fullQ) navigate(searchHash(state.lang, fullQ));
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
    setDropdownVisible(false);
    $searchInput.blur();
    $topbar.classList.remove('search-open');
    navigate(searchHash(state.lang, q));
  } else if (e.key === 'Escape') {
    setDropdownVisible(false);
    $searchInput.blur();
    $topbar.classList.remove('search-open');
  }
});

document.getElementById('searchToggleBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = !$topbar.classList.contains('search-open');
  $topbar.classList.toggle('search-open', open);
  if (open) $searchInput.focus();
  else setDropdownVisible(false);
});

/* ===== In-page find ===== */
const finder = createFinder({
  bar: document.getElementById('findBar'),
  input: document.getElementById('findInput'),
  countEl: document.getElementById('findCount'),
  prevBtn: document.getElementById('findPrev'),
  nextBtn: document.getElementById('findNext'),
  closeBtn: document.getElementById('findClose'),
  getRoot: () => document.getElementById('wikiProse'),
  tr: (k, v) => t(k, v),
});
$findBtn.addEventListener('click', () => (finder.isOpen() ? finder.close() : finder.open()));

/* ===== Topbar Controls & Shortcuts ===== */
async function switchLang(newLang) {
  if (newLang === state.lang) return;
  const route = parseRoute();
  const oldLang = route.lang || state.lang;
  state.lang = newLang;
  store.set('folio_lang', newLang);
  applyPreferences();

  if (route.view === 'article') {
    showToast(t('langLooking'));
    const target = await getLangLink(oldLang, route.title, newLang);
    if (parseRoute().view !== 'article') return; // user navigated away meanwhile
    if (target) {
      navigate(articleHash(newLang, target));
    } else {
      showToast(t('langNoCounterpart'));
      navigate(searchHash(newLang, route.title.replace(/_/g, ' ')));
    }
  } else if (route.view === 'search') {
    navigate(searchHash(newLang, route.query));
  } else {
    renderRoute();
  }
}

document.querySelectorAll('.lang-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchLang(btn.dataset.lang));
});

const $appearancePopover = document.getElementById('appearancePopover');
const $appearanceBtn = document.getElementById('appearanceBtn');

function isAppearanceOpen() {
  return !$appearancePopover.classList.contains('hidden') && $appearancePopover.dataset.animState !== 'closing';
}

function setAppearanceOpen(wantOpen, immediate = false) {
  $appearanceBtn.setAttribute('aria-expanded', String(wantOpen));
  if (wantOpen) {
    openOverlay($appearancePopover, {
      from: { opacity: 0, transform: 'translateY(-8px) scale(0.96)' },
      to: { opacity: 1, transform: 'translateY(0) scale(1)' },
      duration: 250,
    });
  } else {
    closeOverlay($appearancePopover, {
      immediate,
      to: { opacity: 0, transform: 'translateY(-6px) scale(0.97)' },
      duration: 170,
    });
  }
}

$appearanceBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setAppearanceOpen(!isAppearanceOpen());
});

[
  ['.theme-pill', 'theme', 'theme'],
  ['.font-pill', 'font', 'font'],
  ['.leading-pill', 'leading', 'leading'],
  ['.measure-pill', 'measure', 'measure'],
].forEach(([sel, dataKey, stateKey]) => {
  document.querySelectorAll(sel).forEach((btn) => {
    btn.addEventListener('click', () => setPref(stateKey, btn.dataset[dataKey]));
  });
});

document.querySelectorAll('.variant-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.variant === state.variant) return;
    setPref('variant', btn.dataset.variant);
    const v = parseRoute().view;
    if (v === 'article' || v === 'home') renderRoute();
  });
});

if ($weightSlider) {
  $weightSlider.addEventListener('input', () => setPref('weight', Number($weightSlider.value)));
}
document.querySelectorAll('.weight-pill').forEach((btn) => {
  btn.addEventListener('click', () => setPref('weight', Number(btn.dataset.weight)));
});

document.getElementById('focusToggle').addEventListener('change', (e) => setPref('focus', e.target.checked));

document.getElementById('randomBtn').addEventListener('click', async (e) => {
  const icon = e.currentTarget.querySelector('svg');
  if (icon && !prefersReducedMotion() && typeof icon.animate === 'function') {
    icon.animate(
      [
        { transform: 'rotate(0deg) scale(1)' },
        { transform: 'rotate(200deg) scale(1.16)', offset: 0.45 },
        { transform: 'rotate(360deg) scale(1)' },
      ],
      { duration: 520, easing: EASE.outExpo }
    );
  }
  try {
    showToast(t('randomPicking'));
    const summary = await getRandomSummary(state.lang);
    const canonical = summary.titles?.canonical || summary.title;
    navigate(articleHash(state.lang, canonical));
  } catch {
    showToast(t('randomFail'));
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.appearance-wrap')) {
    setAppearanceOpen(false);
  }
  if (!e.target.closest('.topbar-search')) {
    setDropdownVisible(false);
    if (!e.target.closest('#searchToggleBtn')) $topbar.classList.remove('search-open');
  }
  if (!e.target.closest('.ref-popover') && !e.target.closest('.wiki-ref-link')) hideRefPopover(false);
  if (!e.target.closest('.hover-card') && !e.target.closest('a[data-wiki-title]')) hideHoverCard(false);
});

function isTypingTarget(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

document.addEventListener('keydown', (e) => {
  if (isLightboxOpen()) {
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft') lightboxStep(-1);
    else if (e.key === 'ArrowRight') lightboxStep(1);
    else if (e.key === 'Tab') {
      const focusables = [$lbClose, $lbPrev, $lbNext].filter((b) => !b.classList.contains('hidden'));
      const idx = focusables.indexOf(document.activeElement);
      e.preventDefault();
      focusables[(idx + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length].focus();
    }
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') {
    setAppearanceOpen(false);
    hideHoverCard(false);
    hideRefPopover(false);
    return;
  }
  if (isTypingTarget(document.activeElement)) return;
  if (e.key === '/') {
    e.preventDefault();
    openSearch();
  } else if (e.key === 'f' || e.key === 'F') {
    if (parseRoute().view === 'article') {
      e.preventDefault();
      finder.open();
    }
  } else if (e.key === 'z' || e.key === 'Z') {
    setPref('focus', !state.focus);
  }
});

/* ===== Scroll: progress bar, TOC spy, auto-hide topbar, progress persistence ===== */
let lastScrollY = window.scrollY;
let scrollTick = false;

function overlaysBlockHiding() {
  return (
    document.activeElement === $searchInput ||
    !$appearancePopover.classList.contains('hidden') ||
    finder.isOpen() ||
    $topbar.classList.contains('search-open')
  );
}

function onScrollFrame() {
  scrollTick = false;
  const isArticle = parseRoute().view === 'article';
  const y = window.scrollY;

  if (!isArticle) {
    $progress.style.width = '0%';
    document.documentElement.classList.remove('topbar-hidden');
    lastScrollY = y;
    return;
  }

  const docH = document.documentElement.scrollHeight - window.innerHeight;
  const pct = docH > 0 ? Math.min(100, Math.max(0, (y / docH) * 100)) : 0;
  $progress.style.width = `${pct}%`;
  updateActiveToc();
  if (state.currentArticle) saveProgressSoon(pct, y);

  // auto-hide topbar while reading down, reveal on scroll up
  if (y > 140 && y > lastScrollY + 6 && !overlaysBlockHiding()) {
    document.documentElement.classList.add('topbar-hidden');
  } else if (y < lastScrollY - 6 || y <= 140) {
    document.documentElement.classList.remove('topbar-hidden');
  }
  lastScrollY = y;
}

window.addEventListener(
  'scroll',
  () => {
    suppressHoverUntil = Date.now() + 160;
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(onScrollFrame);
  },
  { passive: true }
);

window.addEventListener('hashchange', renderRoute);

/* ===== Service worker (offline reading + installable PWA) ===== */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Init
applyPreferences();
renderRoute();
