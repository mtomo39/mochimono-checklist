const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../data.js');

const KEY = 'packing-checklists-v1';
const BACKUP = 'packing-checklists-v1-before-v18';

function fakeStorage(init = {}, failKeys = []){
  const map = new Map(Object.entries(init));
  return {
    map,
    getItem: k => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => {
      if(failKeys.some(f => k.startsWith(f))) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    }
  };
}
const node = (id, name, children = [], extra = {}) =>
  ({ id, name, note:'', checked:false, collapsed:false, children, ...extra });
const v17 = () => ({
  lists: [
    { id:'l1', name:'旅行', color:'#FF9500', filter:'unchecked', mode:'check', items:[
      node('n1', '衛生品', [node('n2', '歯ブラシ', [], { checked:true }), node('n3', 'マスク')], { collapsed:true }),
      node('n4', '財布', [], { note:'メモ' }),
    ]},
    { id:'l2', name:'買い物', color:'#007AFF', filter:'all', mode:'edit', items:[] },
  ],
  currentListId: null,
  templates: [{ id:'t1', name:'出張', items:[node('n5', '名刺')] }],
});
function allIds(state){
  const ids = [];
  const walk = n => { ids.push(n.id); n.children.forEach(walk); };
  [...state.lists, ...(state.templates || [])].forEach(l => { ids.push(l.id); l.items.forEach(walk); });
  return ids;
}
const assertUniqueIds = state => {
  const ids = allIds(state);
  assert.equal(new Set(ids).size, ids.length);
};

test('初版の形式を読める', () => {
  const s = D.normalizeData({
    lists:[{ id:'a', name:'旅行', filter:'all', items:[node('b', '財布', [], { checked:true })] }],
    currentListId:null
  });
  assert.equal(s.lists[0].name, '旅行');
  assert.equal(s.lists[0].mode, 'edit');
  assert.equal(s.lists[0].items[0].checked, true);
  assert.equal('templates' in s, false);
});

test('v17の形式は変わらず、引数も変更しない', () => {
  const input = v17();
  assert.deepEqual(D.normalizeData(input), v17());
  assert.deepEqual(input, v17());
});

test('名前が空の項目を許す', () => {
  const d = v17(); d.lists[0].items[1].name = '';
  assert.equal(D.normalizeData(d).lists[0].items[1].name, '');
});

test('省略された値だけを補う', () => {
  const s = D.normalizeData({ lists:[{ name:'x', items:[{ name:'y', children:[] }] }] });
  const { id, ...item } = s.lists[0].items[0];
  assert.deepEqual(item, { name:'y', note:'', checked:false, collapsed:false, children:[] });
  assert.ok(id && s.lists[0].id);
  assert.equal(s.lists[0].filter, 'all');
});

test('重複したIDは2つ目以降だけ振り直す', () => {
  const d = v17(); d.lists.push(structuredClone(d.lists[0]));
  const s = D.normalizeData(d);
  assertUniqueIds(s);
  assert.deepEqual(s.lists[0], v17().lists[0]);
  assert.equal(s.lists[2].name, '旅行');
});

test('不正なデータを断る', () => {
  const noChildren = v17(); delete noChildren.lists[0].items[0].children[0].children;
  const badTemplates = v17(); badTemplates.templates = 'x';
  const bad = [null, [], {}, 'a', { lists:[null] }, { lists:['a'] }, { lists:[{ id:'x', name:'bad' }] },
    { lists:[{ id:'x', items:[] }] }, noChildren, badTemplates];
  bad.forEach(b => assert.throws(() => D.normalizeData(b), Error, JSON.stringify(b)));
});

test('初回起動はサンプルと旅行テンプレートを用意する', () => {
  const st = fakeStorage();
  const r = D.openStorage(st, 1);
  assert.equal(r.state.lists.length, 1);
  assert.deepEqual(r.state.templates.map(t => t.name), ['旅行の持ち物']);
  assert.equal(r.canSave, true);
  assert.equal(r.brokenKey, null);
  assert.equal(st.map.size, 0);
});

test('更新前のデータを1回だけ複製する', () => {
  const raw = JSON.stringify(v17());
  const st = fakeStorage({ [KEY]: raw });
  assert.deepEqual(D.openStorage(st, 1).state, v17());
  assert.equal(st.getItem(BACKUP), raw);
  st.setItem(KEY, JSON.stringify({ lists:[] }));
  D.openStorage(st, 2);
  assert.equal(st.getItem(BACKUP), raw);
});

test('複製に失敗しても起動する', () => {
  const raw = JSON.stringify(v17());
  const st = fakeStorage({ [KEY]: raw }, [BACKUP]);
  const r = D.openStorage(st, 1);
  assert.deepEqual(r.state, v17());
  assert.equal(r.canSave, true);
  assert.equal(st.getItem(KEY), raw);
});

test('消した旅行テンプレートは復活しない', () => {
  const d = v17(); d.templates = [];
  assert.deepEqual(D.openStorage(fakeStorage({ [KEY]: JSON.stringify(d) }), 1).state.templates, []);
  delete d.templates;
  assert.equal(D.openStorage(fakeStorage({ [KEY]: JSON.stringify(d) }), 1).state.templates.length, 1);
});

test('読めないデータを退避する', () => {
  for(const raw of ['{broken', '{"lists":[{"id":"x","name":"bad"}]}', 'null']){
    const st = fakeStorage({ [KEY]: raw });
    const r = D.openStorage(st, 123);
    assert.ok(r.brokenKey.startsWith('packing-checklists-v1-broken-'));
    assert.equal(st.getItem(r.brokenKey), raw);
    assert.equal(r.canSave, true);
    assert.equal(r.state.lists.length, 1);
  }
});

test('退避にも失敗したら保存を止める', () => {
  const st = fakeStorage({ [KEY]: '{broken' }, [KEY]);
  const r = D.openStorage(st, 1);
  assert.equal(r.canSave, false);
  assert.equal(r.brokenKey, null);
  assert.equal(st.getItem(KEY), '{broken');
});

test('自分の書き出しを追加しても、別のコピーになる', () => {
  const s = v17();
  D.appendImport(s, D.normalizeData(v17()));
  assert.equal(s.lists.length, 4);
  assertUniqueIds(s);
  assert.equal(s.lists[2].items[0].collapsed, true);
  assert.equal(s.lists[2].items[0].children[0].checked, true);
  assert.equal(s.lists[2].mode, 'check');
  assert.deepEqual(s.lists.slice(0, 2), v17().lists);
});

test('追加では、名前と構成が同じテンプレートを増やさない', () => {
  const s = v17();
  const imported = v17();
  imported.templates[0].id = 'other';
  imported.templates[0].items[0].id = 'other2';
  D.appendImport(s, imported);
  assert.equal(s.templates.length, 1);
  imported.templates[0].items[0].name = '印鑑';
  D.appendImport(s, imported);
  assert.equal(s.templates.length, 2);
  assertUniqueIds(s);
});

test('templatesのないJSONも追加できる', () => {
  const s = v17(); const old = v17(); delete old.templates;
  D.appendImport(s, old);
  assert.equal(s.templates.length, 1);
});

test('templatesのないJSONで上書きすると、今のテンプレートが残る', () => {
  const s = v17();
  D.overwriteImport(s, { lists:[{ id:'z', name:'新', filter:'all', mode:'edit', items:[] }] });
  assert.deepEqual(s.lists.map(l => l.name), ['新']);
  assert.deepEqual(s.templates, v17().templates);
});

test('templatesが空のJSONで上書きすると、空になる', () => {
  const s = v17();
  D.overwriteImport(s, { lists:[], templates:[] });
  assert.deepEqual(s.templates, []);
});

test('書き出しに、v17が知らない項目がない', () => {
  const s = D.openStorage(fakeStorage({ [KEY]: JSON.stringify(v17()) }), 1).state;
  D.appendImport(s, v17());
  const allowed = {
    root:['lists', 'currentListId', 'templates'], group:['id', 'name', 'color', 'filter', 'mode', 'items'],
    node:['id', 'name', 'note', 'checked', 'collapsed', 'children']
  };
  const only = (o, keys) => assert.deepEqual(Object.keys(o).filter(k => !keys.includes(k)), []);
  const walk = n => { only(n, allowed.node); n.children.forEach(walk); };
  only(s, allowed.root);
  [...s.lists, ...s.templates].forEach(g => { only(g, allowed.group); g.items.forEach(walk); });
});

test('取り除いた要素を元の位置に戻せる', () => {
  for(const id of ['a', 'b', 'c']){
    const arr = [{ id:'a' }, { id:'b' }, { id:'c' }];
    const restore = D.takeOut(arr, id);
    assert.equal(arr.some(x => x.id === id), false);
    restore();
    assert.deepEqual(arr.map(x => x.id), ['a', 'b', 'c']);
  }
});

test('取り除いた後に件数が減っても戻せる', () => {
  const arr = [{ id:'a' }, { id:'b' }, { id:'c' }];
  const restore = D.takeOut(arr, 'c');
  arr.length = 0;
  restore();
  assert.deepEqual(arr, [{ id:'c' }]);
});

test('戻しても、取り除いた後の変更は残る', () => {
  const arr = [{ id:'a', checked:false }, { id:'b' }];
  const restore = D.takeOut(arr, 'b');
  arr[0].checked = true;
  restore();
  assert.deepEqual(arr, [{ id:'a', checked:true }, { id:'b' }]);
});
