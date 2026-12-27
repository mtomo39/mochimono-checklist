const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const sw = read('sw.js');
const assets = [...sw.match(/ASSETS = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);

test('app.jsとsw.jsの版番号が一致する', () => {
  const app = read('app.js').match(/APP_VERSION = '(v\d+)'/)[1];
  const cache = sw.match(/CACHE_NAME = CACHE_PREFIX \+ '(v\d+)'/)[1];
  assert.equal(app, cache);
  assert.ok(Number(app.slice(1)) >= 18);
});

test('index.htmlが使うファイルをすべてキャッシュする', () => {
  const used = [...read('index.html').matchAll(/(?:src|href)="([^"]+)"/g)].map(m => './' + m[1]);
  assert.ok(used.includes('./data.js'));
  assert.deepEqual(used.filter(f => !assets.includes(f)), []);
});

test('キャッシュするファイルがすべて存在する', () => {
  assert.deepEqual(assets.filter(f => !fs.existsSync(path.join(__dirname, '..', f))), []);
});
