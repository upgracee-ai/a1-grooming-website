// 배포할 때 Vercel이 실행하는 스크립트 (node build.mjs)
// posts/ 폴더의 글(.md)을 읽어 dist/ 폴더에 아래를 만든다.
//   - 블로그 목록  /blog/
//   - 글 한 편씩   /blog/<글주소>/
//   - RSS          /rss.xml
//   - 사이트맵     /sitemap.xml
//   - robots.txt   (정식 오픈 전에는 검색 막기)
// 설정은 site.config.json 한 곳에서 바꾼다.

import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync, cpSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';

const ROOT = import.meta.dirname;
const OUT = join(ROOT, 'dist');
const POSTS = join(ROOT, 'posts');
const cfg = JSON.parse(readFileSync(join(ROOT, 'site.config.json'), 'utf8'));
const SITE = cfg.siteUrl.replace(/\/+$/, '');
const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜

// ---------- 도우미 ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xml = (s) => esc(s).replace(/'/g, '&apos;');
const url = (p) => SITE + p;
const encPath = (slug) => '/blog/' + encodeURIComponent(slug) + '/';
const fail = (msg) => { console.error('\n[글 오류] ' + msg + '\n'); process.exit(1); };

function rfc822(dateStr) {
  const d = new Date(dateStr + 'T09:00:00+09:00');
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const k = new Date(d.getTime() + 9 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');
  return `${days[k.getUTCDay()]}, ${p(k.getUTCDate())} ${mons[k.getUTCMonth()]} ${k.getUTCFullYear()} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())}:00 +0900`;
}
const koDate = (s) => { const [y, m, d] = s.split('-').map(Number); return `${y}년 ${m}월 ${d}일`; };

// ---------- 글 머리말(--- 사이의 제목·날짜) ----------
function parseFront(src, file) {
  const m = src.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) fail(`${file}: 맨 위에 --- 로 감싼 제목·날짜가 없어요.`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: m[2] };
}

// ---------- 간단한 마크다운 → HTML ----------
function imgSrc(src) {
  if (/^https?:\/\//.test(src) || src.startsWith('/')) return src;
  return '/blog/' + src.replace(/^\.?\/?/, '');
}
function inline(s) {
  let t = esc(s);
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, src) => `<img src="${imgSrc(src)}" alt="${a}" loading="lazy">`);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, txt, href) => {
    const ext = /^https?:\/\//.test(href) && !href.startsWith(SITE);
    return `<a href="${href}"${ext ? ' target="_blank" rel="noopener"' : ''}>${txt}</a>`;
  });
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return t;
}
function md(src) {
  const lines = src.replace(/\r/g, '').split('\n');
  const out = [];
  let para = [], list = null;
  const flushP = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.tag}>` + list.items.map((i) => `<li>${inline(i)}</li>`).join('') + `</${list.tag}>`); list = null; } };
  const flush = () => { flushP(); flushL(); };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) { flush(); continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flush(); out.push(m[1].length === 3 ? `<h3>${inline(m[2])}</h3>` : `<h2>${inline(m[2])}</h2>`); continue; }
    if (/^(-{3,}|\*{3,})$/.test(line)) { flush(); out.push('<hr>'); continue; }
    if ((m = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/))) { flush(); out.push(`<figure><img src="${imgSrc(m[2])}" alt="${esc(m[1])}" loading="lazy"></figure>`); continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { flush(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    if ((m = line.match(/^[-*]\s+(.*)$/)) || (m = line.match(/^\d+[.)]\s+(.*)$/))) {
      flushP();
      const tag = /^\d/.test(line) ? 'ol' : 'ul';
      if (!list || list.tag !== tag) { flushL(); list = { tag, items: [] }; }
      list.items.push(m[1]);
      continue;
    }
    flushL();
    para.push(line);
  }
  flush();
  return out.join('\n');
}
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- 글 읽기 ----------
const posts = [];
if (existsSync(POSTS)) {
  for (const f of readdirSync(POSTS)) {
    if (extname(f) !== '.md' || f.startsWith('_')) continue; // _로 시작하는 파일은 양식·메모라서 건너뜀
    const { meta, body } = parseFront(readFileSync(join(POSTS, f), 'utf8'), f);
    if (String(meta.draft).toLowerCase() === 'true') continue; // 임시 글
    if (!meta.title) fail(`${f}: title(제목)이 없어요.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date || '')) fail(`${f}: date(날짜)를 2026-12-10 처럼 적어 주세요.`);
    if (meta.date > TODAY) continue; // 예약 글: 날짜가 되면 다음 배포 때 올라감
    const slug = (meta.slug || basename(f, '.md').replace(/^\d{4}-\d{2}-\d{2}-?/, '')).trim();
    if (!slug || /[\/\\?#]/.test(slug)) fail(`${f}: 글 주소(파일 이름)에 / ? # 는 쓸 수 없어요.`);
    if (posts.some((p) => p.slug === slug)) fail(`${f}: 같은 글 주소가 이미 있어요 (${slug}).`);
    const html = md(body);
    posts.push({
      file: f, slug, title: meta.title, date: meta.date,
      updated: /^\d{4}-\d{2}-\d{2}$/.test(meta.updated || '') ? meta.updated : meta.date,
      description: meta.description || plain(html).slice(0, 110) + (plain(html).length > 110 ? '…' : ''),
      image: meta.image ? imgSrc(meta.image) : '',
      html, path: encPath(slug),
    });
  }
}
posts.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.file < b.file ? 1 : -1));

// ---------- 공통 페이지 틀 ----------
const robotsMeta = cfg.launched ? '' : '<meta name="robots" content="noindex, nofollow">\n';
const ICON = readFileSync(join(ROOT, 'index.html'), 'utf8').match(/<link rel="icon"[^>]*>/)?.[0] || '';
const CSS = `
:root{--bg:#070b18;--bg-2:#0a1124;--ink:#fff;--ink-2:rgba(255,255,255,.78);--ink-3:rgba(255,255,255,.52);--line:rgba(255,255,255,.1);--acc:#8fd3ff;--acc-ink:#061633;--glow:rgba(143,211,255,.45);--ease:cubic-bezier(0.16,1,0.3,1);
--sans:"Inter","Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;--mono:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;--pad:clamp(20px,5vw,48px)}
*{box-sizing:border-box}html{background:var(--bg);-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:17px;line-height:1.7;letter-spacing:-0.02em;word-break:keep-all;overflow-wrap:break-word;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}::selection{background:var(--acc);color:var(--acc-ink)}
:focus-visible{outline:2px solid var(--acc);outline-offset:3px;border-radius:8px}
.wrap{max-width:1200px;margin:0 auto;padding:0 var(--pad)}.narrow{max-width:760px}
.mono{font-family:var(--mono);font-size:13px;text-transform:uppercase;letter-spacing:.1em;color:var(--ink-3)}
header{position:sticky;top:0;z-index:10;background:rgba(7,11,24,.78);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);border-bottom:1px solid var(--line)}
.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:68px}
.logo{display:inline-flex;align-items:center;gap:10px;min-height:44px;font-weight:700;letter-spacing:-0.03em}
.logo b{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;font-size:15px;color:var(--acc-ink);background:linear-gradient(180deg,#fff,var(--acc));box-shadow:0 0 18px var(--glow)}
.bar nav{display:flex;align-items:center;gap:4px}
.bar nav a{min-height:44px;display:inline-flex;align-items:center;padding:0 14px;border-radius:999px;font-size:15px;color:var(--ink-2);transition:background .3s var(--ease),color .3s var(--ease)}
.bar nav a:hover{background:rgba(255,255,255,.07);color:#fff}
.bar nav a.cta{color:var(--acc-ink);background:linear-gradient(180deg,#fff,var(--acc));font-weight:600;box-shadow:0 0 18px var(--glow)}
.bar nav a.cta:hover{transform:translateY(-1px)}
h1{margin:0;font-size:clamp(34px,5.6vw,64px);line-height:1.12;letter-spacing:-0.04em}
.head{padding:clamp(56px,9vw,110px) 0 clamp(28px,4vw,44px)}
.head .lead{margin-top:18px;color:var(--ink-2);font-size:clamp(17px,1.8vw,20px)}
.list{list-style:none;margin:0 0 clamp(80px,10vw,130px);padding:0;border-top:1px solid var(--line)}
.list a{display:grid;grid-template-columns:150px 1fr auto;gap:20px;align-items:baseline;padding:28px 0;border-bottom:1px solid var(--line);transition:background .3s var(--ease)}
.list a:hover{background:rgba(143,211,255,.04)}.list a:hover .t{color:var(--acc)}
.list .t{font-size:clamp(20px,2.4vw,26px);font-weight:700;letter-spacing:-0.03em;line-height:1.3;transition:color .3s var(--ease)}
.list .d{display:block;margin-top:8px;font-size:15px;color:var(--ink-3);line-height:1.6}
.list .go{color:var(--acc);font-size:20px}
.empty{padding:40px 0 120px;color:var(--ink-3)}
.post .meta{margin-top:18px;color:var(--ink-3);font-size:15px}
.body{padding-bottom:40px;font-size:18px;line-height:1.85;color:var(--ink-2)}
.body>*{margin:0 0 1.15em}
.body h2{margin:2em 0 .7em;font-size:clamp(24px,3vw,30px);line-height:1.3;color:#fff;letter-spacing:-0.03em}
.body h3{margin:1.7em 0 .6em;font-size:21px;line-height:1.35;color:#fff}
.body strong{color:#fff}
.body a{color:var(--acc);text-decoration:underline;text-underline-offset:3px}
.body ul,.body ol{padding-left:1.3em}.body li{margin:.35em 0}
.body blockquote{margin-left:0;padding:4px 0 4px 20px;border-left:3px solid var(--acc);color:#fff}
.body hr{border:0;border-top:1px solid var(--line);margin:2.4em 0}
.body figure{margin:1.8em 0}.body img{display:block;max-width:100%;height:auto;border-radius:16px}
.back{display:flex;flex-wrap:wrap;gap:12px;padding:32px 0 clamp(80px,10vw,120px);border-top:1px solid var(--line)}
.btn{display:inline-flex;align-items:center;gap:8px;min-height:48px;padding:0 20px;border-radius:14px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.06);font-weight:600;transition:transform .3s var(--ease),background .3s var(--ease)}
.btn:hover{transform:translateY(-2px);background:rgba(255,255,255,.1)}.btn:active{transform:translateY(1px)}
.btn.p{color:var(--acc-ink);background:linear-gradient(180deg,#fff,var(--acc));border-color:transparent;box-shadow:0 0 18px var(--glow)}
footer{border-top:1px solid var(--line);padding:28px 0 40px;color:var(--ink-3);font-size:14px}
footer .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px}
@media (max-width:640px){.list a{grid-template-columns:1fr auto;gap:6px 14px}.list .mono{grid-column:1/-1}.bar nav a.home{display:none}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;
function page({ title, description, path, ogType = 'website', image = '', main, extraHead = '' }) {
  const full = url(path);
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${robotsMeta}<meta name="theme-color" content="#070b18">
<link rel="canonical" href="${esc(full)}">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(full)}">
<meta property="og:locale" content="ko_KR">
${image ? `<meta property="og:image" content="${esc(image.startsWith('http') ? image : url(image))}">\n` : ''}<link rel="alternate" type="application/rss+xml" title="${esc(cfg.blogTitle)}" href="/rss.xml">
${ICON}
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700&display=swap">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<style>${CSS}</style>
${extraHead}</head>
<body>
<header><div class="wrap bar">
  <a class="logo" href="/" aria-label="에이원 애견미용학원 처음으로"><b aria-hidden="true">A1</b><span>에이원</span></a>
  <nav aria-label="블로그 메뉴"><a class="home" href="/">학원 소개</a><a href="/blog/">블로그</a><a class="cta" href="${esc(cfg.talkUrl)}">상담 예약 ↗</a></nav>
</div></header>
<main id="main">
${main}
</main>
<footer><div class="wrap"><span>© ${TODAY.slice(0, 4)} ${esc(cfg.siteName)}</span><a href="/rss.xml">RSS</a></div></footer>
</body>
</html>
`;
}

// ---------- 출력 ----------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'blog'), { recursive: true });

// 첫 화면: 오픈 여부에 맞춰 검색 막기 줄을 넣거나 뺀다
let home = readFileSync(join(ROOT, 'index.html'), 'utf8');
if (cfg.launched) home = home.replace(/[ \t]*<!--[^>]*검색엔진 노출 막기[^>]*-->\r?\n/, '').replace(/[ \t]*<meta name="robots" content="noindex, nofollow">\r?\n/, '');
writeFileSync(join(OUT, 'index.html'), home);

// 글에 쓰는 사진
if (existsSync(join(POSTS, 'images'))) cpSync(join(POSTS, 'images'), join(OUT, 'blog', 'images'), { recursive: true });

// 블로그 목록
const listHtml = posts.length
  ? `<ul class="list">${posts.map((p) => `
  <li><a href="${p.path}"><span class="mono">${p.date.replace(/-/g, '.')}</span><span><span class="t">${esc(p.title)}</span><span class="d">${esc(p.description)}</span></span><span class="go" aria-hidden="true">→</span></a></li>`).join('')}
</ul>`
  : `<p class="empty">곧 첫 글이 올라와요.</p>`;
writeFileSync(join(OUT, 'blog', 'index.html'), page({
  title: `블로그 | ${cfg.siteName}`,
  description: cfg.blogDescription,
  path: '/blog/',
  main: `<section class="wrap narrow">
  <div class="head"><span class="mono">Blog</span><h1 style="margin-top:14px">에이원 블로그</h1><p class="lead">${esc(cfg.blogDescription)}</p></div>
  ${listHtml}
</section>`,
}));

// 글 한 편씩
for (const p of posts) {
  mkdirSync(join(OUT, 'blog', p.slug), { recursive: true });
  const ld = { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: p.description, datePublished: p.date, dateModified: p.updated, mainEntityOfPage: url(p.path), author: { '@type': 'Organization', name: cfg.siteName }, publisher: { '@type': 'Organization', name: cfg.siteName }, ...(p.image ? { image: p.image.startsWith('http') ? p.image : url(p.image) } : {}) };
  writeFileSync(join(OUT, 'blog', p.slug, 'index.html'), page({
    title: `${p.title} | ${cfg.siteName}`,
    description: p.description,
    path: p.path,
    ogType: 'article',
    image: p.image,
    extraHead: `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>\n`,
    main: `<article class="wrap narrow post">
  <div class="head"><span class="mono">Blog</span><h1 style="margin-top:14px">${esc(p.title)}</h1><p class="meta"><time datetime="${p.date}">${koDate(p.date)}</time></p></div>
  <div class="body">
${p.html}
  </div>
  <div class="back"><a class="btn" href="/blog/">← 글 목록</a><a class="btn p" href="${esc(cfg.talkUrl)}">톡톡으로 상담하기 ↗</a></div>
</article>`,
  }));
}

// RSS
const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>${xml(cfg.blogTitle)}</title>
  <link>${xml(url('/blog/'))}</link>
  <description>${xml(cfg.blogDescription)}</description>
  <language>ko</language>
  <lastBuildDate>${rfc822(posts[0]?.updated || TODAY)}</lastBuildDate>
  <atom:link href="${xml(url('/rss.xml'))}" rel="self" type="application/rss+xml"/>
${posts.slice(0, 50).map((p) => `  <item>
    <title>${xml(p.title)}</title>
    <link>${xml(url(p.path))}</link>
    <guid isPermaLink="true">${xml(url(p.path))}</guid>
    <pubDate>${rfc822(p.date)}</pubDate>
    <description>${xml(p.description)}</description>
    <content:encoded><![CDATA[${p.html.replace(/src="\//g, `src="${SITE}/`).replace(/href="\//g, `href="${SITE}/`).replace(/]]>/g, ']]]]><![CDATA[>')}]]></content:encoded>
  </item>`).join('\n')}
</channel>
</rss>
`;
writeFileSync(join(OUT, 'rss.xml'), rss);

// 사이트맵
const homeDate = new Date(statSync(join(ROOT, 'index.html')).mtime.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const entries = [
  { loc: url('/'), lastmod: homeDate },
  { loc: url('/blog/'), lastmod: posts[0]?.updated || homeDate },
  ...posts.map((p) => ({ loc: url(p.path), lastmod: p.updated })),
];
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((e) => `  <url><loc>${xml(e.loc)}</loc><lastmod>${e.lastmod}</lastmod></url>`).join('\n')}
</urlset>
`);

// robots.txt
writeFileSync(join(OUT, 'robots.txt'), cfg.launched
  ? `User-agent: *\nAllow: /\n\nSitemap: ${url('/sitemap.xml')}\n`
  : `User-agent: *\nDisallow: /\n# 정식 오픈 전이라 검색을 막아 둠. site.config.json 의 launched 를 true 로 바꾸면 풀림.\n`);

console.log(`완료: 글 ${posts.length}편 → dist/ (blog, rss.xml, sitemap.xml, robots.txt)${cfg.launched ? '' : ' · 오픈 전이라 검색 막힘'}`);
