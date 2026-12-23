// 배포할 때 Vercel이 실행하는 스크립트 (node build.mjs)
// dist/ 폴더에 아래를 만든다.
//   - index.html   첫 화면 + 네이버 블로그 최신 글 3개(배포 시점 기준. 화면에서 다시 최신으로 갱신됨)
//   - courses/     교육과정·교육비 페이지 (academy.json + courses.template.html)
//   - night-class/ job/ how-to-choose/  질문 하나에 페이지 하나 (guides.mjs)
//   - llms.txt     AI가 읽는 학원 요약 · public/ 폴더의 아이콘과 검색 알림용 키 파일
//   - sitemap.xml  사이트맵
//   - robots.txt   정식 오픈 전에는 검색 막기
// 설정은 site.config.json 한 곳에서 바꾼다.

import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { fetchFeed } from './lib/naver-feed.mjs';
import makeGuides, { updated as guidesUpdated } from './guides.mjs';
import { more, columns as makeColumns } from './guides-more.mjs';

const ROOT = import.meta.dirname;
const OUT = join(ROOT, 'dist');
const cfg = JSON.parse(readFileSync(join(ROOT, 'site.config.json'), 'utf8'));
const SITE = cfg.siteUrl.replace(/\/+$/, '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(join(ROOT, 'images'), join(OUT, 'images'), { recursive: true });

cpSync(join(ROOT, 'public'), OUT, { recursive: true });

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

// 학원 정보(academy.json) → 화면과 다르면 배포를 멈춘다
const ac = JSON.parse(readFileSync(join(ROOT, 'academy.json'), 'utf8'));
const won = (n) => n.toLocaleString('en-US') + '원';
for (const c of ac.courses) {
  const card = home.match(new RegExp(`<article class="course[^"]*" id="${c.id}">.*?</article>`, 's'))?.[0] || '';
  if (!card.includes(`<h3>${c.name}`) || !card.includes(won(c.price)) || !card.includes(c.hours)) throw new Error(`첫 화면 과정 카드와 academy.json(교육청 신고값)이 달라요: ${c.name}`);
}
// 신고하지 않은 과정 카드가 화면에 있으면 멈춘다
for (const id of home.matchAll(/<article class="course[^"]*" id="([^"]+)"/g)) if (!ac.courses.some((c) => c.id === id[1])) throw new Error(`academy.json에 없는 과정 카드: ${id[1]}`);
if (!home.includes(`교육과정 ${ac.courses.length}가지`)) throw new Error('과정 개수 제목이 academy.json과 달라요');
// 학원법 제15조③: 광고에 등록번호·학원 명칭 표시 → 빠지면 배포를 멈춘다
if (!home.includes(ac.notice) || !readFileSync(join(ROOT, 'courses.template.html'), 'utf8').includes(ac.notice)) throw new Error('정원·교습기간·기타경비 안내가 없어요');
if (!home.includes(ac.regNo) || !home.includes(ac.regName)) throw new Error('첫 화면에 학원 등록번호·명칭이 없어요');
if (!readFileSync(join(ROOT, 'courses.template.html'), 'utf8').includes(ac.regNo)) throw new Error('교육비 페이지에 학원 등록번호가 없어요');
for (const f of ac.faq) if (!home.includes(`<summary>${f.q}</summary><p>${f.a}</p>`)) throw new Error(`첫 화면 질문과 academy.json이 달라요: ${f.q}`);

const ORG = SITE + '/#academy';
const day = (d, opens, closes) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: d, opens, closes });
const course = (c) => ({
  '@type': 'Offer', price: c.price, priceCurrency: 'KRW', url: SITE + '/courses/',
  priceSpecification: { '@type': 'UnitPriceSpecification', price: c.price, priceCurrency: 'KRW', unitText: c.unit },
  itemOffered: { '@type': 'Course', name: c.name, description: [c.desc, '교습시간 ' + c.hours, c.len, c.note].filter(Boolean).join(' / '), provider: { '@id': ORG } },
});
const org = {
  '@type': ['EducationalOrganization', 'LocalBusiness'], '@id': ORG, name: ac.name, legalName: ac.regName, identifier: { '@type': 'PropertyValue', name: ac.regOffice + ' 학원 등록번호', value: ac.regNo }, description: ac.desc, url: SITE + '/',
  image: ['share.jpg', 'classroom.webp', 'live-scissoring-full.webp', 'scissor-demo-full.webp'].map((f) => `${SITE}/images/${f}`), telephone: '+82-' + ac.phone.slice(1),
  address: { '@type': 'PostalAddress', addressCountry: 'KR', addressRegion: '경기도', addressLocality: '하남시', streetAddress: ac.street },
  openingHoursSpecification: [day(['Monday', 'Friday'], '10:00', '17:00'), day(['Tuesday', 'Wednesday', 'Thursday'], '10:00', '22:00')],
  geo: { '@type': 'GeoCoordinates', latitude: ac.geo[0], longitude: ac.geo[1] }, areaServed: ac.areas,
  sameAs: ac.links,
  hasOfferCatalog: { '@type': 'OfferCatalog', name: '교육과정과 교육비', itemListElement: ac.courses.map(course) },
};
const faqLd = { '@type': 'FAQPage', mainEntity: ac.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) };
const ld = (...g) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': g }).replace(/</g, '\\u003c')}</script>`;
const site = { '@type': 'WebSite', '@id': SITE + '/#site', name: ac.name, url: SITE + '/', inLanguage: 'ko', publisher: { '@id': ORG } };
const page = { '@type': 'WebPage', '@id': SITE + '/courses/', name: '교육과정과 교육비', url: SITE + '/courses/', inLanguage: 'ko', dateModified: ac.updated, isPartOf: { '@id': SITE + '/#site' }, about: { '@id': ORG },
  breadcrumb: { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: ac.name, item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: '교육과정과 교육비', item: SITE + '/courses/' }] } };
// 첫 화면에 있는 사진을 설명(alt)까지 그대로 가져다 쓴다
const pic = (f) => {
  const tag = [...home.matchAll(/<img[^>]*>/g)].map((m) => m[0]).find((t) => t.includes('images/' + f));
  if (!tag) throw new Error('첫 화면에 없는 사진: ' + f);
  const at = (n) => tag.match(new RegExp(`\\b${n}="([^"]*)"`))?.[1];
  const small = f.replace('.webp', '-640.webp');
  return `<div class="pic${+at('height') > +at('width') ? ' tall' : ''}"><img src="/images/${f}"${tag.includes(small) ? ` srcset="/images/${small} 640w, /images/${f} ${at('width')}w" sizes="(max-width:1000px) 92vw, 900px"` : ''} width="${at('width')}" height="${at('height')}" loading="lazy" decoding="async" alt="${at('alt')}"></div>`;
};
const base = makeGuides(ac, won);
const guides = [...more(ac, won, pic), ...base];
const columns = makeColumns(ac, won, pic);
if (!home.includes('<!--GUIDES-->')) throw new Error('첫 화면에 안내 페이지 링크 자리가 없어요');
const guideLinks = (skip) => `<div class="guides"><h3>조금 더 자세한 답</h3><ul>${guides.filter((g) => g.slug !== skip).map((g) => `<li><a href="/${g.slug}/">${esc(g.link)} <span aria-hidden="true">→</span></a></li>`).join('')}<li><a href="/column/">애견미용 칼럼 <span aria-hidden="true">→</span></a></li></ul></div>`;
home = home.replace('<!--GUIDES-->', () => guideLinks());
home = home.replace('<!--JSONLD-->', () => ld(org, site, faqLd));
writeFileSync(join(OUT, 'index.html'), home);

// 교육과정·교육비 페이지
const rows = ac.courses.map((c) => `<tr><th scope="row">${esc(c.name)}${c.tag ? ` <small>${esc(c.tag)}</small>` : ''}<span class="tag">${esc(c.note)}</span></th><td>${esc(c.desc)}${c.len ? `<span class="len">${esc(c.len)}</span>` : ''}</td><td class="hrs">${esc(c.hours)}</td><td class="won"><small>${c.unit}</small> ${won(c.price)}</td></tr>`).join('\n');
const tpl = readFileSync(join(ROOT, 'courses.template.html'), 'utf8');
mkdirSync(join(OUT, 'courses'), { recursive: true });
writeFileSync(join(OUT, 'courses', 'index.html'), tpl
  .replace('<!--ROBOTS-->', cfg.launched ? '' : '<meta name="robots" content="noindex, nofollow">')
  .replace('<!--ICON-->', () => home.match(/<link rel="icon"[^>]*>/)?.[0] || '')
  .replaceAll('{{SITE}}', SITE).replace('<!--ROWS-->', () => rows).replace('<!--JSONLD-->', () => ld(org, site, page)).replace('{{UPDATED}}', ac.updated.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1년 $2월 $3일')));

// 질문별 안내 페이지: 교육비 페이지의 머리·모양을 그대로 쓰고 본문만 바꾼다
const kday = (d) => d.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1년 $2월 $3일');
const columnPages = columns.map((c) => ({ ...c, slug: 'column/' + c.slug, h1: c.title, title: `${c.title} | 에이원`, article: true,
  body: `<p class="asof">글 에이원 애견미용학원 · ${kday(c.date)}</p>\n${c.body}` }));
const columnIndex = { slug: 'column', title: '애견미용 칼럼 | 하남 에이원 애견미용학원', desc: '애견미용을 배우는 분들이 자주 묻는 질문에 하남 에이원 애견미용학원이 한 편씩 답해요.', h1: '애견미용 칼럼',
  lead: '하남 에이원 애견미용학원이 애견미용을 배우는 분들의 질문에 한 편씩 답해요.',
  body: `<div class="guides"><ul>${columnPages.map((c) => `<li><a href="/${c.slug}/">${esc(c.h1)} <span class="date">${kday(c.date)}</span></a></li>`).join('')}</ul></div>` };
for (const g of [...guides, columnIndex, ...columnPages]) {
  const url = `${SITE}/${g.slug}/`;
  const gp = { ...page, '@id': url, url, name: g.h1, description: g.desc, dateModified: guidesUpdated, breadcrumb: { '@type': 'BreadcrumbList', itemListElement: [page.breadcrumb.itemListElement[0], { '@type': 'ListItem', position: 2, name: g.h1, item: url }] } };
  if (g.article) {
    Object.assign(gp, { '@type': 'Article', headline: g.h1, datePublished: g.date, dateModified: g.date, author: { '@id': ORG }, publisher: { '@id': ORG }, image: SITE + '/images/share.jpg', mainEntityOfPage: url });
    gp.breadcrumb = { ...gp.breadcrumb, itemListElement: [page.breadcrumb.itemListElement[0], { '@type': 'ListItem', position: 2, name: '애견미용 칼럼', item: SITE + '/column/' }, { '@type': 'ListItem', position: 3, name: g.h1, item: url }] };
  }
  const main = `<main class="wrap guide">
<h1>${esc(g.h1)}</h1>
<p class="lead">${g.lead}</p>
${g.body.trimStart().startsWith('<div class="pic') ? g.body.replace('loading="lazy" ', 'fetchpriority="high" ') : g.body}
<div class="btns"><a class="btn p" href="https://talk.naver.com/wjbnion">톡톡으로 물어보기</a><a class="btn" href="tel:${ac.phone}">전화 상담</a><a class="btn" href="/courses/">전체 교육과정과 교육비</a></div>
${guideLinks(g.slug)}
<p class="asof" style="margin:40px 0">${kday(guidesUpdated)} 기준 · ${ac.regName} · ${ac.regOffice} 등록 ${ac.regNo}<br>${ac.notice}</p>
</main>`;
  const out = tpl
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(g.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, (_, a) => a + esc(g.desc))
    .replace(/(<meta property="og:title" content=")[^"]*/, (_, a) => a + esc(g.h1))
    .replace(/(<meta property="og:description" content=")[^"]*/, (_, a) => a + esc(g.desc))
    .replaceAll('{{SITE}}/courses/', url).replaceAll('{{SITE}}', SITE)
    .replace('<!--ROBOTS-->', cfg.launched ? '' : '<meta name="robots" content="noindex, nofollow">')
    .replace('<!--ICON-->', () => home.match(/<link rel="icon"[^>]*>/)?.[0] || '')
    .replace('<!--JSONLD-->', () => ld(org, site, gp))
    .replace(/<main[\s\S]*<\/main>/, () => main);
  mkdirSync(join(OUT, g.slug), { recursive: true });
  writeFileSync(join(OUT, g.slug, 'index.html'), out);
}

// AI가 읽는 요약
writeFileSync(join(OUT, 'llms.txt'), `# ${ac.name}

> ${ac.desc}

- 주소: 경기 하남시 ${ac.street} (미사역 5번 출구 도보 7분)
- 전화: ${ac.phone} · 네이버 톡톡: https://talk.naver.com/wjbnion
- 운영: 월·금 10:00–17:00(자유 실습, 원하는 분만), 화·수·목 10:00–22:00, 토·일 휴무
- 정규반 시간대: 오전 10:00–14:00, 오후 14:00–18:00, 야간 18:00–22:00
- 학원 등록: ${ac.regOffice} ${ac.regNo}
- 기준일: ${ac.updated}

## 교육과정과 교습비
${ac.courses.map((c) => `- ${c.name}: ${c.hours}, ${c.unit} ${won(c.price)}. ${c.desc} (${c.note})`).join('\n')}
${ac.notice}

## 페이지
- [학원 소개](${SITE}/)
- [교육과정과 교육비](${SITE}/courses/)
${[...guides, columnIndex, ...columnPages].map((g) => `- [${g.h1}](${SITE}/${g.slug}/)`).join('\n')}
${ac.links.map((l) => `- ${l}`).join('\n')}

## 자주 묻는 질문
${ac.faq.map((f) => `### ${f.q}\n${f.a}`).join('\n\n')}
`);

// 사이트맵
const lastmod = ac.updated; // academy.json 의 updated. 내용을 고치면 날짜도 바꾼다
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${esc(SITE + '/')}</loc><lastmod>${lastmod}</lastmod></url>
  <url><loc>${esc(SITE + '/courses/')}</loc><lastmod>${lastmod}</lastmod></url>
${[...guides, columnIndex, ...columnPages].map((g) => `  <url><loc>${esc(`${SITE}/${g.slug}/`)}</loc><lastmod>${g.date || (g.slug === 'column' ? columns[0].date : guidesUpdated)}</lastmod></url>`).join('\n')}
</urlset>
`);

// 칼럼 새 글 알림(RSS)
writeFileSync(join(OUT, 'rss.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${esc(ac.name)} 칼럼</title><link>${SITE}/column/</link><description>${esc(columnIndex.desc)}</description><language>ko</language>
<atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml"/>
${columnPages.map((c) => `<item><title>${esc(c.h1)}</title><link>${SITE}/${c.slug}/</link><guid>${SITE}/${c.slug}/</guid><pubDate>${new Date(c.date + 'T09:00:00+09:00').toUTCString()}</pubDate><description>${esc(c.lead)}</description></item>`).join('\n')}
</channel></rss>
`);

// robots.txt
writeFileSync(join(OUT, 'robots.txt'), cfg.launched
  ? `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n${cfg.daumTool ? `\n${cfg.daumTool}\n` : ''}`
  : `User-agent: *\nDisallow: /\n# 정식 오픈 전이라 검색을 막아 둠. site.config.json 의 launched 를 true 로 바꾸면 풀림.\n`);

console.log(`완료: 네이버 블로그 글 ${items.length}개 채움 → dist/${cfg.launched ? '' : ' · 오픈 전이라 검색 막힘'}`);
