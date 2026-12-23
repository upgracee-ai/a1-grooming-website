// 공개한 뒤 새 페이지를 빙·네이버에 알린다: node tools/indexnow.mjs  (실제로 보낼 때만 --send)
import { readdirSync } from 'node:fs';
const host = 'www.a1-grooming.com';
const key = readdirSync(new URL('../public/', import.meta.url)).find((f) => /^[0-9a-f]{32}\.txt$/.test(f)).slice(0, 32);
const map = await (await fetch(`https://${host}/sitemap.xml`)).text();
const urlList = [...map.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
const live = (await (await fetch(`https://${host}/${key}.txt`)).text()).trim() === key;
console.log(urlList, '키 파일 공개됨:', live);
if (!live) throw new Error('키 파일이 아직 공개되지 않았어요');
if (process.argv.includes('--send')) for (const to of ['https://api.indexnow.org/indexnow', 'https://searchadvisor.naver.com/indexnow']) {
  const r = await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList }) });
  console.log(to, r.status);
}
