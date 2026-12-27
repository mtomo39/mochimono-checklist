// ===== データ処理(画面に触れない部分) =====
const STORAGE_KEY = 'packing-checklists-v1';
const BACKUP_KEY = STORAGE_KEY + '-before-v18';
const BROKEN_KEY_PREFIX = STORAGE_KEY + '-broken-';
const LIST_COLORS = ['#FF9500','#007AFF','#34C759','#AF52DE','#FF3B30','#5AC8FA','#FFCC00','#FF2D55'];

const uid = () => Math.random().toString(36).slice(2, 10);

const DEFAULT_TRAVEL_TEMPLATE_ID = 'tmpl-travel-default';

// テンプレート内のノードを手早く組み立てるためのヘルパー
function tn(name, children=[]){
  return { id:uid(), name, note:'', checked:false, collapsed:false, children };
}

function buildDefaultTravelTemplate(){
  return {
    id: DEFAULT_TRAVEL_TEMPLATE_ID,
    name: '旅行の持ち物',
    items: [
      tn('iPhone', [
        tn('iPhone'),
        tn('充電アダプタ'),
        tn('ライトニングケーブル'),
        tn('モバイルバッテリー'),
        tn('TYPE-Cケーブル'),
      ]),
      tn('衛生品', [
        tn('歯ブラシ'), tn('歯磨き粉'), tn('デンタルフロス'), tn('歯間ブラシ'),
        tn('マスク'), tn('ハンカチ'), tn('ポケットティッシュ'), tn('クシ'),
      ]),
      tn('薬', [
        tn('ロキソプロフェン'), tn('太田胃酸'), tn('葛根湯'),
        tn('正露丸'), tn('虫刺され'), tn('酔い止め'),
      ]),
      tn('着替え', [
        tn('下着✖️泊数'), tn('靴下✖️泊数✖️2'),
      ]),
      tn('財布'),
      tn('メガネケース'),
      tn('メガネ'),
      tn('腕時計'),
      tn('折り畳み傘'),
      tn('数珠'),
      tn('礼服（法事）', [
        tn('礼服'), tn('ベルト'), tn('ワイシャツ'), tn('インナー白'),
        tn('ネクタイ黒'), tn('ハンカチ白'), tn('靴下'), tn('革靴'), tn('フクサ'),
      ]),
    ]
  };
}

function buildTutorialList(){
  const list = { id:uid(), name:'使い方ガイド(サンプル)', color:LIST_COLORS[0], filter:'all', mode:'edit', items:[] };

  const hierarchyDemo = newNode('階層のサンプル(▼を押して開いてみて)');
  const child1 = newNode('子項目1: 「⇥」ボタンで前の項目の子にできるよ');
  const child2 = newNode('子項目2: 「⇤」ボタンで階層をひとつ戻せるよ');
  const grandchild = newNode('孫項目: こうやってさらに深い階層も作れるよ');
  child1.children.push(grandchild);
  hierarchyDemo.children.push(child1, child2);

  const featuresDemo = newNode('べんりな機能まとめ');
  featuresDemo.children.push(
    newNode('上のバーで「すべて/未チェック」を切り替えられるよ'),
    newNode('名前の入力中に改行を押すと、次の項目を続けて追加できるよ'),
    newNode('まちがえて削除しても、すぐなら「元に戻す」で戻せるよ'),
    newNode('「すべてチェック」「すべて解除」でリスト全体をリセットできるよ'),
    newNode('「書き出し(JSON)」でバックアップ、「読み込み」で復元できるよ')
  );

  list.items.push(
    newNode('◯をタップするとチェックできるよ(子階層も連動するよ)'),
    newNode('文字をタップすると名前をその場で編集できるよ'),
    hierarchyDemo,
    featuresDemo,
    newNode('このリストは削除してOK。自分の持ち物リストを作ろう!')
  );
  return list;
}

function newNode(name='', note=''){
  return { id:uid(), name, note, checked:false, collapsed:false, children:[] };
}

// テンプレートから複製する時用: 新しいidを振り、チェック状態はまっさらにする
function cloneNodeFresh(node){
  return {
    id: uid(),
    name: node.name,
    note: node.note || '',
    checked: false,
    collapsed: false,
    children: node.children.map(cloneNodeFresh)
  };
}

function findNode(nodes, id){
  for(const n of nodes){
    if(n.id===id) return n;
    const found = findNode(n.children, id);
    if(found) return found;
  }
  return null;
}

// node の { 所属している配列, その配列内でのindex, 親ノード(ルート直下ならnull) } を探す
function locate(list, id){
  function search(nodes, parent){
    for(let i=0;i<nodes.length;i++){
      if(nodes[i].id === id) return { arr: nodes, idx: i, parent };
      const found = search(nodes[i].children, nodes[i]);
      if(found) return found;
    }
    return null;
  }
  return search(list.items, null);
}

function setCheckedRecursive(node, value){
  node.checked = value;
  node.children.forEach(c => setCheckedRecursive(c, value));
}

// あるノードから上へ辿りながら、「直下の子が全部チェック済みか」に基づいて
// 親のチェック状態を自動的に揃えていく(子が全部揃えば親もON、揃わなければ親はOFF)
function syncCheckedUpward(list, nodeId){
  let current = findNode(list.items, nodeId);
  while(current){
    if(current.children.length > 0){
      current.checked = current.children.every(c => c.checked);
    }
    const loc = locate(list, current.id);
    current = loc.parent;
  }
}

function countDirect(node){
  const total = node.children.length;
  const checked = node.children.filter(c=>c.checked).length;
  return { total, checked };
}

// 末端(子を持たない項目)だけを数える。親(カテゴリ)は数に含めない方が実態に合う
function countAll(nodes){
  let total=0, checked=0;
  nodes.forEach(n=>{
    if(n.children.length === 0){
      total++; if(n.checked) checked++;
    }else{
      const sub = countAll(n.children);
      total += sub.total; checked += sub.checked;
    }
  });
  return { total, checked };
}

function nodeHasVisibleDescendant(node){
  if(!node.checked) return true;
  return node.children.some(nodeHasVisibleDescendant);
}

// 保存データや読み込んだJSONを検査し、省略された値だけを補った複製を返す。不正なら例外を投げる
function normalizeData(data){
  const copy = JSON.parse(JSON.stringify(data));
  const seen = new Set();
  const isObject = o => o !== null && typeof o === 'object';
  const check = ok => { if(!ok) throw new Error('形式が違うよ'); };
  const fixId = o => {
    if(typeof o.id !== 'string' || !o.id || seen.has(o.id)) o.id = uid();
    seen.add(o.id);
  };
  const fixNode = n => {
    check(isObject(n) && typeof n.name === 'string' && Array.isArray(n.children));
    fixId(n);
    if(typeof n.note !== 'string') n.note = '';
    n.checked = !!n.checked;
    n.collapsed = !!n.collapsed;
    n.children.forEach(fixNode);
  };
  const fixGroup = g => {
    check(isObject(g) && typeof g.name === 'string' && Array.isArray(g.items));
    fixId(g);
    g.items.forEach(fixNode);
  };

  check(isObject(copy) && Array.isArray(copy.lists));
  copy.lists.forEach(l => {
    fixGroup(l);
    if(l.filter !== 'unchecked') l.filter = 'all';
    if(l.mode !== 'check') l.mode = 'edit';
  });
  if(copy.templates !== undefined){
    check(Array.isArray(copy.templates));
    copy.templates.forEach(fixGroup);
  }
  return copy;
}

// 保存データを開く。読めないときは元の文字列を退避し、退避もできなければ canSave を false にして上書きを防ぐ
function openStorage(storage, now){
  let raw = null, state = null, brokenKey = null, canSave = true;
  try{ raw = storage.getItem(STORAGE_KEY); }
  catch(e){ console.error('load failed', e); canSave = false; }

  if(raw !== null){
    try{
      if(storage.getItem(BACKUP_KEY) === null) storage.setItem(BACKUP_KEY, raw);
    }catch(e){ console.warn('backup failed', e); }
    try{
      state = normalizeData(JSON.parse(raw));
    }catch(e){
      console.error('load failed', e);
      try{
        storage.setItem(BROKEN_KEY_PREFIX + now, raw);
        brokenKey = BROKEN_KEY_PREFIX + now;
      }catch(e2){ console.error('quarantine failed', e2); canSave = false; }
    }
  }
  if(!state) state = { lists:[buildTutorialList()], currentListId:null };
  // templates がないのは初回起動か古い版のデータだけ。空の配列なら、利用者が消したので復活させない
  if(!state.templates) state.templates = [buildDefaultTravelTemplate()];
  return { state, brokenKey, canSave };
}

// arr から取り除き、元の位置へ戻す関数を返す
function takeOut(arr, id){
  const idx = arr.findIndex(x => x.id === id);
  const [taken] = arr.splice(idx, 1);
  return () => { arr.splice(Math.min(idx, arr.length), 0, taken); };
}

// idやチェック状態を除いた、テンプレートの名前と構成
function templateContent(tmpl){
  const content = n => [n.name, n.note, n.children.map(content)];
  return JSON.stringify([tmpl.name, tmpl.items.map(content)]);
}

// imported は normalizeData を通したもの。重複したidは後ろに足した側だけ振り直される
function appendImport(state, imported){
  const known = new Set(state.templates.map(templateContent));
  const added = (imported.templates || []).filter(t => !known.has(templateContent(t)));
  const merged = normalizeData({ lists:[...state.lists, ...imported.lists], templates:[...state.templates, ...added] });
  state.lists = merged.lists;
  state.templates = merged.templates;
}

function overwriteImport(state, imported){
  state.lists = imported.lists;
  if(imported.templates) state.templates = imported.templates; // 古い版のJSONにはないので、今のものを残す
}

if(typeof module !== 'undefined'){
  module.exports = {
    STORAGE_KEY, BROKEN_KEY_PREFIX, LIST_COLORS, uid, newNode, cloneNodeFresh, locate, syncCheckedUpward, countAll,
    normalizeData, openStorage, appendImport, overwriteImport, takeOut
  };
}
