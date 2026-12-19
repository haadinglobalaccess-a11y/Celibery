// Tells Bing, Yandex and the other IndexNow search engines about every page in the live sitemap.
// Run after a deploy that changes content: node scripts/indexnow.mjs
// The key is public by design: the engines read it from /<key>.txt to confirm we own the site.
import fs from 'node:fs';

const host = 'celibery.international';
const file = fs.readdirSync(new URL('../client/public/', import.meta.url)).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!file) throw new Error('IndexNow key file not found in client/public');
const key = file.slice(0, -4);

const xml = await (await fetch(`https://${host}/sitemap.xml`)).text();
const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error('No pages found in the sitemap');

const r = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host, key, keyLocation: `https://${host}/${file}`, urlList }),
});
console.log(`${urlList.length} pages sent, answer ${r.status} ${await r.text()}`);
if (!r.ok) process.exit(1);
