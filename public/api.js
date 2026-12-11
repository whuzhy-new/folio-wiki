const API_USER_AGENT = 'FolioWikiProto/0.1 (https://github.com/folio-wiki; dev@example.org)';

const memoryCache = {
  index: null,
  feeds: null,
  articles: new Map(),
  summaries: new Map(),
  searches: new Map(),
};

function normTitle(title) {
  return decodeURIComponent(String(title || ''))
    .trim()
    .replace(/\s+/g, '_');
}

function wikiHeaders(lang, accept = 'application/json') {
  const h = {
    'Api-User-Agent': API_USER_AGENT,
    'Accept': accept,
  };
  if (lang === 'zh') {
    h['Accept-Language'] = 'zh-cn';
  }
  return h;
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
  const cacheKey = `${lang}:${canonical}`;

  if (memoryCache.articles.has(cacheKey)) {
    return memoryCache.articles.get(cacheKey);
  }

  // 1. Check local real snapshot first
  const index = await loadLocalIndex();
  const match = index.articles.find(
    (item) =>
      item.lang === lang &&
      (normTitle(item.canonical) === canonical || normTitle(item.title) === canonical)
  );

  if (match) {
    const res = await fetch(`./${match.file}`);
    if (res.ok) {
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
    fetch(`${base}/page/summary/${encoded}`, { headers: wikiHeaders(lang, 'application/json') }),
    fetch(`${base}/page/html/${encoded}`, { headers: wikiHeaders(lang, 'text/html; charset=utf-8') }),
  ]);

  if (!summaryRes.ok || !htmlRes.ok) {
    throw new Error(`未找到词条「${rawTitle}」或实时请求失败 (${summaryRes.status})`);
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
  const cacheKey = `${lang}:${canonical}`;

  if (memoryCache.summaries.has(cacheKey)) {
    return memoryCache.summaries.get(cacheKey);
  }

  const index = await loadLocalIndex();
  const match = index.articles.find(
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
  const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encoded}`, {
    headers: wikiHeaders(lang, 'application/json'),
  });
  if (!res.ok) return null;
  const data = await res.json();
  memoryCache.summaries.set(cacheKey, data);
  return data;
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
    const res = await fetch(url, { headers: wikiHeaders(lang, 'application/json'), signal });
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
  const res = await fetch(url, { headers: wikiHeaders(lang, 'application/json') });
  if (!res.ok) throw new Error('搜索接口暂不可用');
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
  const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/random/summary`, {
    headers: wikiHeaders(lang, 'application/json'),
  });
  if (!res.ok) throw new Error('随机条目加载失败');
  return res.json();
}
