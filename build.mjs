// 배포할 때 Vercel이 실행하는 스크립트 (node build.mjs)
// dist/ 폴더에 아래를 만든다.
//   - index.html   첫 화면 + 네이버 블로그 최신 글 3개(배포 시점 기준. 화면에서 다시 최신으로 갱신됨)
//   - sitemap.xml  사이트맵
//   - robots.txt   정식 오픈 전에는 검색 막기
// 설정은 site.config.json 한 곳에서 바꾼다.

import { readFileSync, writeFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fetchFeed } from './lib/naver-feed.mjs';

const ROOT = import.meta.dirname;
const OUT = join(ROOT, 'dist');
const cfg = JSON.parse(readFileSync(join(ROOT, 'site.config.json'), 'utf8'));
const SITE = cfg.siteUrl.replace(/\/+$/, '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let home = readFileSync(join(ROOT, 'index.html'), 'utf8');

// 오픈 여부에 맞춰 검색 막기 줄을 넣거나 뺀다
if (cfg.launched) home = home.replace(/[ \t]*<!--[^>]*검색엔진 노출 막기[^>]*-->\r?\n/, '').replace(/[ \t]*<meta name="robots" content="noindex, nofollow">\r?\n/, '');

// 네이버 블로그 최신 글을 미리 채워 둔다 (실패하면 빈 칸 그대로 → 화면에서 다시 시도)
let items = [];
try { items = await fetchFeed(cfg.naverBlogId, 3); } catch (e) { console.warn('네이버 블로그 글을 못 읽음:', e.message); }
if (items.length) {
  const li = items.map((p) => `<li><a href="${esc(p.link)}" target="_blank" rel="noopener" data-track="click_blog" data-loc="news"><span class="mono">${esc(p.date)}${p.category ? ' · ' + esc(p.category) : ''}</span><b>${esc(p.title)}</b><span class="go" aria-hidden="true">↗</span></a></li>`).join('');
  home = home.replace(/(<ul class="news" id="news"[^>]*>)[\s\S]*?(<\/ul>)/, `$1${li}$2`);
}
writeFileSync(join(OUT, 'index.html'), home);

// 사이트맵
const lastmod = new Date(statSync(join(ROOT, 'index.html')).mtime.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${esc(SITE + '/')}</loc><lastmod>${lastmod}</lastmod></url>
</urlset>
`);

// robots.txt
writeFileSync(join(OUT, 'robots.txt'), cfg.launched
  ? `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`
  : `User-agent: *\nDisallow: /\n# 정식 오픈 전이라 검색을 막아 둠. site.config.json 의 launched 를 true 로 바꾸면 풀림.\n`);

console.log(`완료: 네이버 블로그 글 ${items.length}개 채움 → dist/${cfg.launched ? '' : ' · 오픈 전이라 검색 막힘'}`);
