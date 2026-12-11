const API_USER_AGENT = 'FolioWikiProto/0.1 (https://github.com/folio-wiki; dev@example.org)';

const memoryCache = {
  index: null,
  feeds: null,
  articles: new Map(),
  summaries: new Map(),
  searches: new Map(),
};

function normTitle(title) {
  return String(title || '')
    .trim()
    .replace(/\s+/g, '_');
}

let currentVariant = 'zh-cn';
export function setVariant(v) {
  currentVariant = ['zh-cn', 'zh-tw', 'zh-hk', 'zh-sg'].includes(v) ? v : 'zh-cn';
}

function wikiHeaders(lang, accept = 'application/json') {
  const h = {
    'Api-User-Agent': API_USER_AGENT,
    'Accept': accept,
  };
  if (lang === 'zh') {
    h['Accept-Language'] = currentVariant;
  }
  return h;
}

export class WikiError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind; // 'notfound' | 'network' | 'ratelimit' | 'server'
    this.status = status;
  }
}

async function timedFetch(url, opts = {}, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  if (opts.signal) opts.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new WikiError('network', '网络不可达或请求超时', 0);
  } finally {
    clearTimeout(t);
  }
}

function statusToError(status) {
  if (status === 404) return new WikiError('notfound', '词条不存在', status);
  if (status === 429) return new WikiError('ratelimit', '请求过于频繁', status);
  return new WikiError('server', `服务暂不可用 (${status})`, status);
}

export async function loadLocalIndex() {
  if (memoryCache.index) return memoryCache.index;
  const res = await fetch('./data/index.json');
  if (!res.ok) throw new Error('无法读取本地快照索引');
  memoryCache.index = await res.json();
  return memoryCache.index;
}

export async function loadFeeds() {
  if (memoryCache.feeds) return memoryCache.feeds;
  const res = await fetch('./data/feeds.json');
  if (!res.ok) throw new Error('无法读取首页真实数据');
  memoryCache.feeds = await res.json();
  return memoryCache.feeds;
}

export async function getArticle(lang, rawTitle) {
  const canonical = normTitle(rawTitle);
  const variantTag = lang === 'zh' ? currentVariant : '';
  const cacheKey = `${lang}${variantTag}:${canonical}`;

  if (memoryCache.articles.has(cacheKey)) {
    return memoryCache.articles.get(cacheKey);
  }

  // 1. Check local real snapshot first (snapshots are zh-cn / en only)
  const index = await loadLocalIndex().catch(() => ({ articles: [] }));
  const match =
    variantTag && variantTag !== 'zh-cn'
      ? null
      : index.articles.find(
          (item) =>
            item.lang === lang &&
            (normTitle(item.canonical) === canonical || normTitle(item.title) === canonical)
        );

  if (match) {
    const res = await fetch(`./${match.file}`).catch(() => null);
    if (res?.ok) {
      const data = await res.json();
      const result = { ...data, source: 'snapshot' };
      memoryCache.articles.set(cacheKey, result);
      memoryCache.summaries.set(cacheKey, data.summary);
      return result;
    }
  }

  // 2. Fallback to live Wikipedia REST API
  const encoded = encodeURIComponent(canonical);
  const base = `https://${lang}.wikipedia.org/api/rest_v1`;
  const [summaryRes, htmlRes] = await Promise.all([
    timedFetch(`${base}/page/summary/${encoded}`, { headers: wikiHeaders(lang, 'application/json') }),
    timedFetch(`${base}/page/html/${encoded}`, { headers: wikiHeaders(lang, 'text/html; charset=utf-8') }),
  ]);

  if (!summaryRes.ok || !htmlRes.ok) {
    throw statusToError(summaryRes.ok ? htmlRes.status : summaryRes.status);
  }

  const [summary, html] = await Promise.all([summaryRes.json(), htmlRes.text()]);
  const result = {
    lang,
    queryTitle: rawTitle,
    summary,
    html,
    media: { items: [] },
    source: 'live',
  };
  memoryCache.articles.set(cacheKey, result);
  memoryCache.summaries.set(cacheKey, summary);
  return result;
}

export async function getSummary(lang, rawTitle) {
  const canonical = normTitle(rawTitle);
  const cacheKey = `${lang}${lang === 'zh' ? currentVariant : ''}:${canonical}`;

  if (memoryCache.summaries.has(cacheKey)) {
    return memoryCache.summaries.get(cacheKey);
  }

  const index = await loadLocalIndex().catch(() => ({ articles: [] }));
  const match =
    lang === 'zh' && currentVariant !== 'zh-cn'
      ? null
      : index.articles.find(
          (item) =>
            item.lang === lang &&
            (normTitle(item.canonical) === canonical || normTitle(item.title) === canonical)
        );
  if (match) {
    const summary = {
      title: match.title,
      description: match.description,
      extract: match.extract,
      thumbnail: match.thumbnail ? { source: match.thumbnail } : null,
      type: match.type,
    };
    memoryCache.summaries.set(cacheKey, summary);
    return summary;
  }

  const encoded = encodeURIComponent(canonical);
  try {
    const res = await timedFetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encoded}`, {
      headers: wikiHeaders(lang, 'application/json'),
    });
    if (!res.ok) return null;
    const data = await res.json();
    memoryCache.summaries.set(cacheKey, data);
    return data;
  } catch {
    return null;
  }
}

const SNAPSHOT_LANG_PAIRS = [
  ['艾伦·图灵', 'Alan_Turing'],
  ['包豪斯', 'Bauhaus'],
  ['旅行者1号', 'Voyager_1'],
  ['苹果_(消歧义)', 'Apple_(disambiguation)'],
];

/** Find the same article in another language via local snapshot pairs first, then live langlinks. */
export async function getLangLink(fromLang, rawTitle, toLang) {
  const canonical = normTitle(rawTitle);
  for (const [zhTitle, enTitle] of SNAPSHOT_LANG_PAIRS) {
    if (fromLang === 'zh' && toLang === 'en' && normTitle(zhTitle) === canonical) return enTitle;
    if (fromLang === 'en' && toLang === 'zh' && normTitle(enTitle) === canonical) return zhTitle;
  }
  const url =
    `https://${fromLang}.wikipedia.org/w/api.php?action=query&prop=langlinks&lllang=${toLang}` +
    `&titles=${encodeURIComponent(canonical)}&redirects=1&format=json&formatversion=2&origin=*`;
  try {
    const res = await timedFetch(url, { headers: { 'Api-User-Agent': API_USER_AGENT } }, 8000);
    if (!res.ok) return null;
    const data = await res.json();
    const link = data?.query?.pages?.[0]?.langlinks?.[0];
    return link?.title ? link.title.replace(/ /g, '_') : null;
  } catch {
    return null;
  }
}

export function getLocalMatchesSync(lang, query = '') {
  const index = memoryCache.index;
  if (!index) return [];
  const q = query.trim().toLowerCase();
  return index.articles
    .filter((a) => {
      if (a.lang !== lang) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.canonical.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q)
      );
    })
    .map((a) => ({
      title: a.title,
      key: a.canonical,
      description: a.description,
      thumbnail: a.thumbnail,
      isLocal: true,
    }));
}

export function getCachedSearchSync(lang, query) {
  return memoryCache.searches.get(`${lang}:${query.trim().toLowerCase()}`) || null;
}

export async function searchTitles(lang, query, signal) {
  const q = query.trim();
  if (!q) return [];

  const cacheKey = `${lang}:${q.toLowerCase()}`;
  if (memoryCache.searches.has(cacheKey)) {
    return memoryCache.searches.get(cacheKey);
  }

  await loadLocalIndex();
  const localHits = getLocalMatchesSync(lang, q);

  try {
    const url = `https://${lang}.wikipedia.org/w/rest.php/v1/search/title?q=${encodeURIComponent(q)}&limit=8`;
    const res = await timedFetch(url, { headers: wikiHeaders(lang, 'application/json'), signal }, 8000);
    if (!res.ok) return localHits;
    const data = await res.json();
    const liveHits = (data.pages || []).map((p) => ({
      title: p.title,
      key: p.key,
      description: p.description || '',
      thumbnail: p.thumbnail?.url
        ? p.thumbnail.url.startsWith('//')
          ? `https:${p.thumbnail.url}`
          : p.thumbnail.url
        : null,
      isLocal: false,
    }));

    const seen = new Set(localHits.map((x) => normTitle(x.key)));
    const merged = [...localHits];
    for (const item of liveHits) {
      if (!seen.has(normTitle(item.key))) {
        seen.add(normTitle(item.key));
        merged.push(item);
      }
    }
    const finalHits = merged.slice(0, 8);
    memoryCache.searches.set(cacheKey, finalHits);
    return finalHits;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return localHits;
  }
}

export async function searchPages(lang, query) {
  const q = query.trim();
  if (!q) return [];
  const url = `https://${lang}.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(q)}&limit=15`;
  const res = await timedFetch(url, { headers: wikiHeaders(lang, 'application/json') });
  if (!res.ok) throw statusToError(res.status);
  const data = await res.json();
  return (data.pages || []).map((p) => ({
    title: p.title,
    key: p.key,
    description: p.description || '',
    excerpt: p.excerpt || '',
    thumbnail: p.thumbnail?.url
      ? p.thumbnail.url.startsWith('//')
        ? `https:${p.thumbnail.url}`
        : p.thumbnail.url
      : null,
  }));
}

export async function getRandomSummary(lang) {
  const res = await timedFetch(`https://${lang}.wikipedia.org/api/rest_v1/page/random/summary`, {
    headers: wikiHeaders(lang, 'application/json'),
  });
  if (!res.ok) throw statusToError(res.status);
  return res.json();
}

/** Try to refresh the home feed (featured / most-read / on-this-day) from the live API. Returns date info or null. */
export async function refreshFeedsLive(lang) {
  const feeds = await loadFeeds().catch(() => null);
  if (!feeds) return null;
  for (const offset of [0, 1]) {
    const dt = new Date(Date.now() - offset * 86400000);
    const yyyy = String(dt.getUTCFullYear());
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    try {
      const res = await timedFetch(
        `https://${lang}.wikipedia.org/api/rest_v1/feed/featured/${yyyy}/${mm}/${dd}`,
        { headers: wikiHeaders(lang, 'application/json') },
        8000
      );
      if (!res.ok) continue;
      feeds[lang] = await res.json();
      feeds.liveInfo = { ...(feeds.liveInfo || {}), [lang]: { date: `${yyyy}-${mm}-${dd}`, isToday: offset === 0 } };
      try {
        const od = await timedFetch(
          `https://${lang}.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`,
          { headers: wikiHeaders(lang, 'application/json') },
          8000
        );
        if (od.ok) feeds[`${lang}OnThisDay`] = await od.json();
      } catch {
        /* keep snapshot on-this-day */
      }
      return feeds.liveInfo[lang];
    } catch {
      return null;
    }
  }
  return null;
}
