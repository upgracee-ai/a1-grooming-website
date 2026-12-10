// /api/naver-blog — 네이버 블로그 최신 글 3개를 JSON으로 돌려준다.
// 30분 동안 저장해 두고 다시 씀(네이버에 매번 묻지 않음).
import { fetchFeed } from '../lib/naver-feed.mjs';

const BLOG_ID = 'grooming2026';

export default async function handler(req, res) {
  try {
    const items = await fetchFeed(BLOG_ID, 3);
    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
    res.status(200).json({ items });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ items: [], error: 'feed unavailable' });
  }
}
