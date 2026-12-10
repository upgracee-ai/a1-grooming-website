// 네이버 블로그 RSS에서 최신 글 목록을 읽는다 (build.mjs와 api/naver-blog.mjs가 함께 씀)
// 제목·분류·날짜·주소만 쓴다. 본문 요약은 쓰지 않는다(실명 등 노출 방지).

export const feedUrl = (id) => `https://rss.blog.naver.com/${id}.xml`;

const cdata = (s = '') => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim();
const unent = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? unent(cdata(m[1])) : ''; };

export function parseFeed(xml, limit = 3) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const link = (tag(it, 'guid') || tag(it, 'link')).split('?')[0];
    if (!/^https:\/\/blog\.naver\.com\//.test(link)) continue;
    const d = new Date(tag(it, 'pubDate'));
    const k = isNaN(d) ? null : new Date(d.getTime() + 9 * 3600e3);
    items.push({
      title: tag(it, 'title'),
      category: tag(it, 'category'),
      date: k ? `${k.getUTCFullYear()}.${String(k.getUTCMonth() + 1).padStart(2, '0')}.${String(k.getUTCDate()).padStart(2, '0')}` : '',
      link,
    });
    if (items.length >= limit) break;
  }
  return items;
}

export async function fetchFeed(id, limit = 3) {
  const r = await fetch(feedUrl(id), { headers: { 'User-Agent': 'Mozilla/5.0 (site feed reader)' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('RSS ' + r.status);
  return parseFeed(await r.text(), limit);
}
