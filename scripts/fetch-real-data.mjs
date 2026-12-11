import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = fileURLToPath(new URL('../public/data', import.meta.url));
const HEADERS = {
  'User-Agent': 'FolioWikiProto/0.1 (https://github.com/folio-wiki; dev@example.org)',
  'Accept': 'application/json',
};

function stripParsoidBloat(html = '') {
  return html
    .replace(/\s(?:data-mw|data-parsoid|data-mw-variant|about)=(?:'[^']*'|"[^"]*")/g, '')
    .replace(/\sid="mw[A-Za-z0-9_-]{2,4}"/g, '');
}

async function fetchJson(url, extraHeaders = {}) {
  const res = await fetch(url, { headers: { ...HEADERS, ...extraHeaders } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

async function fetchText(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': HEADERS['User-Agent'],
      'Accept': 'text/html; charset=utf-8',
      ...extraHeaders,
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.text();
}

async function fetchArticle(lang, title, extraHeaders = {}) {
  const encoded = encodeURIComponent(title);
  const base = `https://${lang}.wikipedia.org/api/rest_v1`;
  const [summary, html, media] = await Promise.all([
    fetchJson(`${base}/page/summary/${encoded}`, extraHeaders),
    fetchText(`${base}/page/html/${encoded}`, extraHeaders),
    fetchJson(`${base}/page/media-list/${encoded}`, extraHeaders).catch(() => ({ items: [] })),
  ]);
  return { lang, queryTitle: title, summary, html: stripParsoidBloat(html), media };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  // Use a recent guaranteed date for featured feed (UTC yesterday to avoid timezone edge)
  const now = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');

  console.log(`Fetching featured feeds for ${yyyy}/${mm}/${dd}...`);

  const [enFeatured, zhFeatured, enOnThisDay, zhOnThisDay] = await Promise.all([
    fetchJson(`https://en.wikipedia.org/api/rest_v1/feed/featured/${yyyy}/${mm}/${dd}`).catch((e) => {
      console.warn('enFeatured failed:', e.message);
      return null;
    }),
    fetchJson(`https://zh.wikipedia.org/api/rest_v1/feed/featured/${yyyy}/${mm}/${dd}`, {
      'Accept-Language': 'zh-cn',
    }).catch((e) => {
      console.warn('zhFeatured failed:', e.message);
      return null;
    }),
    fetchJson(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`).catch(() => null),
    fetchJson(`https://zh.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`, {
      'Accept-Language': 'zh-cn',
    }).catch(() => null),
  ]);

  const targets = [
    { lang: 'zh', title: '艾伦·图灵', headers: { 'Accept-Language': 'zh-cn' } },
    { lang: 'zh', title: '包豪斯', headers: { 'Accept-Language': 'zh-cn' } },
    { lang: 'zh', title: '旅行者1号', headers: { 'Accept-Language': 'zh-cn' } },
    { lang: 'zh', title: '苹果_(消歧义)', headers: { 'Accept-Language': 'zh-cn' } },
    { lang: 'en', title: 'Alan_Turing', headers: {} },
    { lang: 'en', title: 'Bauhaus', headers: {} },
    { lang: 'en', title: 'Voyager_1', headers: {} },
    { lang: 'en', title: 'Apple_(disambiguation)', headers: {} },
  ];

  const articles = {};
  for (const t of targets) {
    console.log(`Fetching [${t.lang}] ${t.title}...`);
    try {
      const data = await fetchArticle(t.lang, t.title, t.headers);
      const key = `${t.lang}:${data.summary.titles?.canonical || t.title}`;
      articles[key] = data;
      // Also index by queryTitle if redirected
      const altKey = `${t.lang}:${t.title}`;
      if (altKey !== key) {
        articles[altKey] = data;
      }
    } catch (err) {
      console.warn(`Failed [${t.lang}] ${t.title}:`, err.message);
    }
  }

  await fs.writeFile(
    path.join(OUT_DIR, 'feeds.json'),
    JSON.stringify({ date: `${yyyy}-${mm}-${dd}`, en: enFeatured, zh: zhFeatured, enOnThisDay, zhOnThisDay }, null, 2)
  );

  // Write index and individual article JSON files so prototype loads fast
  const index = [];
  const writtenKeys = new Set();
  for (const [key, data] of Object.entries(articles)) {
    const canonical = data.summary.titles?.canonical || data.queryTitle;
    const slug = `${data.lang}__${encodeURIComponent(canonical)}`;
    if (!writtenKeys.has(slug)) {
      writtenKeys.add(slug);
      await fs.writeFile(path.join(OUT_DIR, `article_${slug}.json`), JSON.stringify(data));
      index.push({
        key: `${data.lang}:${canonical}`,
        lang: data.lang,
        canonical,
        title: data.summary.title,
        description: data.summary.description || '',
        extract: data.summary.extract || '',
        type: data.summary.type || 'standard',
        thumbnail: data.summary.thumbnail?.source || null,
        file: `data/article_${slug}.json`,
      });
    }
  }

  await fs.writeFile(path.join(OUT_DIR, 'index.json'), JSON.stringify({ generatedAt: new Date().toISOString(), articles: index }, null, 2));
  console.log(`Done! Saved ${index.length} articles and feeds to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
