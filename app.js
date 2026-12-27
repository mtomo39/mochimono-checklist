// ===== 持ち物チェックリスト app.js =====
const APP_VERSION = 'v18'; // 更新時は sw.js の CACHE_NAME も揃える

// インポートしたJSONのcolorフィールドをそのままHTMLに埋め込むと属性エスケープの危険があるため、
// 正しいカラーコード(#RRGGBB)かどうかを必ず検証してから使う
function sanitizeHexColor(c){
  return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : null;
}

let selectedNodeId = null; // 今タップして選択中の項目(この項目だけ操作ボタンを表示する)

/** state = { lists: [ {id,name,color,filter,mode,items:[node,...]} ] , currentListId, templates } */
const { state, canSave } = openStorage(localStorage, Date.now());

function findList(id){ return state.lists.find(l => l.id===id); }

let saveFailed = false;
function save(){
  if(!canSave) return false; // 読めなかった元のデータを上書きしない
  try{
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if(saveFailed){ saveFailed = false; showStartupNotice(); }
    return true;
  }catch(e){
    console.error('save failed', e);
    saveFailed = true;
    showNotice('保存できなかったよ。書き出しでバックアップしてね。', [{ label:'書き出し', onClick:exportState }]);
    return false;
  }
}

// ===== 画面上部のお知らせ =====
const noticeEl = document.getElementById('notice');
function hideNotice(){ noticeEl.classList.add('hidden'); }
function showNotice(text, buttons){
  const p = document.createElement('p');
  p.textContent = text;
  noticeEl.replaceChildren(p, ...buttons.map(({ label, onClick })=>{
    const b = document.createElement('button');
    b.className = 'mini-btn';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }));
  noticeEl.classList.remove('hidden');
}

// 読めなかった保存データが残っていれば知らせる
function showStartupNotice(){
  if(!canSave){
    showNotice('前のデータを読めなかったよ。元のデータを守るため、今回は保存しないよ。', [
      { label:'元のデータを書き出し', onClick:()=> downloadText(localStorage.getItem(STORAGE_KEY), 'packing-checklists-broken.txt') }
    ]);
    return;
  }
  const key = Object.keys(localStorage).find(k => k.startsWith(BROKEN_KEY_PREFIX));
  if(!key){ hideNotice(); return; }
  showNotice('前のデータを読めなかったので、別の場所に残してあるよ。', [
    { label:'書き出し', onClick:()=> downloadText(localStorage.getItem(key), 'packing-checklists-broken.txt') },
    { label:'破棄', onClick:()=>{
      if(confirm('残してある前のデータを破棄する?(元に戻せないよ)')){
        localStorage.removeItem(key);
        showStartupNotice();
      }
    } }
  ]);
}

function downloadText(text, filename){
  const url = URL.createObjectURL(new Blob([text], {type:'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
function exportState(){ downloadText(JSON.stringify(state, null, 2), 'packing-checklists.json'); }

// ===== DOM refs =====
const viewLists = document.getElementById('view-lists');
const viewDetail = document.getElementById('view-detail');
const listsContainer = document.getElementById('lists-container');
const treeRoot = document.getElementById('tree-root');
const detailTitle = document.getElementById('detail-title');
const progressFill = document.getElementById('progress-fill');
const progressLabel = document.getElementById('progress-label');

// ===== 削除の取り消し(直前の1件だけ) =====
const undoBar = document.getElementById('undo-bar');
const undoText = document.getElementById('undo-text');
let undoRestore = null;
let undoTimer = null;

function clearUndo(){
  clearTimeout(undoTimer);
  undoRestore = null;
  undoBar.classList.add('hidden');
}
function offerUndo(name, restore){
  clearUndo();
  undoRestore = restore;
  undoText.textContent = `「${name}」を削除したよ`;
  undoBar.classList.remove('hidden');
  undoTimer = setTimeout(clearUndo, 6000);
}
document.getElementById('btn-undo').addEventListener('click', ()=>{
  if(!undoRestore) return;
  undoRestore();
  clearUndo();
  save();
  if(state.currentListId){
    renderDetail();
  }else{
    renderLists();
    if(!templatePicker.classList.contains('hidden')) renderTemplatePicker();
  }
});

// ===== 項目の追加と編集 =====
// まだ名前のない新規項目: id -> 追加する前の親のチェック状態
const drafts = new Map();

// 入力中の名前を確定する。iPhoneではボタンを押しても入力欄のblurが起きないため、描き直す前に必ず呼ぶ
function commitEditing(){
  const active = document.activeElement;
  if(active && active.isContentEditable) active.blur();
}

// 入力の途中でアプリを切り替えて、そのまま終了されても、名前を失わない
document.addEventListener('visibilitychange', ()=>{ if(document.hidden) commitEditing(); });

function addDraft(list, arr, idx, parent){
  commitEditing();
  const node = newNode();
  drafts.set(node.id, parent ? parent.checked : false);
  arr.splice(idx, 0, node);
  if(parent) syncCheckedUpward(list, parent.id);
  selectedNodeId = node.id;
  save(); renderDetail();
  focusNodeName(node.id);
}
function addSiblingAfter(list, node){
  const { arr, idx, parent } = locate(list, node.id);
  addDraft(list, arr, idx+1, parent);
}

// 名前を付けずに入力を終えた新規項目を消す
function discardDraft(list, node, wrap){
  const { arr, idx, parent } = locate(list, node.id);
  arr.splice(idx, 1);
  if(parent){
    if(parent.children.length === 0) parent.checked = drafts.get(node.id);
    syncCheckedUpward(list, parent.id);
  }
  drafts.delete(node.id);
  if(selectedNodeId === node.id) selectedNodeId = null;
  save();
  // すぐに消すと行がずれ、いま押しているボタンのタップが外れるので、少し待つ
  wrap.inert = true;
  setTimeout(()=>{
    const active = document.activeElement;
    if(state.currentListId === list.id && !(active && active.isContentEditable)) renderDetail();
    else wrap.remove();
  }, 200);
}

// 画面を描き直さずに選択を移す(描き直すと入力欄が作り直され、1回のタップで編集に入れない)
function selectNode(list, node, wrap){
  if(selectedNodeId === node.id) return;
  selectedNodeId = node.id;
  treeRoot.querySelectorAll('.node-row.selected').forEach(el => el.classList.remove('selected'));
  treeRoot.querySelectorAll('.node-toolsrow').forEach(el => el.remove());
  const row = wrap.querySelector('.node-row');
  row.classList.add('selected');
  row.after(buildToolsRow(node, list));
}

// ===== 画面遷移 =====
function showLists(){
  commitEditing();
  state.currentListId = null;
  selectedNodeId = null;
  viewDetail.classList.add('hidden');
  viewLists.classList.remove('hidden');
  document.getElementById('template-picker').classList.add('hidden');
  renderLists();
  save();
}
function showDetail(id, focusTitle=false){
  commitEditing();
  state.currentListId = id;
  selectedNodeId = null;
  viewDetail.classList.remove('hidden');
  viewLists.classList.add('hidden');
  renderDetail();
  save();
  if(focusTitle){
    detailTitle.focus();
    document.execCommand('selectAll', false, null);
  }
}

// ===== 一覧画面 描画 =====
function renderLists(){
  listsContainer.innerHTML = '';
  if(state.lists.length===0){
    listsContainer.classList.add('hidden');
    let hint = document.getElementById('lists-empty-hint');
    if(!hint){
      hint = document.createElement('div');
      hint.id = 'lists-empty-hint';
      hint.className = 'empty-hint';
      hint.textContent = 'まだリストがないよ。「＋ 新しいリスト」から作ろう。';
      listsContainer.parentNode.insertBefore(hint, listsContainer);
    }
    hint.classList.remove('hidden');
    return;
  }
  listsContainer.classList.remove('hidden');
  const hint = document.getElementById('lists-empty-hint');
  if(hint) hint.classList.add('hidden');

  state.lists.forEach((list, idx)=>{
    const {total, checked} = countAll(list.items);
    const color = sanitizeHexColor(list.color) || LIST_COLORS[idx % LIST_COLORS.length];
    const row = document.createElement('div');
    row.className = 'list-row';
    row.innerHTML = `
      <span class="list-icon" style="background:${color}">✓</span>
      <span class="lr-name"></span>
      <span class="lr-count">${total>0 ? (total-checked) : ''}</span>
      <button class="lr-move" title="上へ移動" ${idx===0 ? 'disabled':''}>↑</button>
      <button class="lr-move" title="下へ移動" ${idx===state.lists.length-1 ? 'disabled':''}>↓</button>
      <button class="lr-del" title="削除">🗑</button>
      <span class="lr-chevron">›</span>
    `;
    row.querySelector('.lr-name').textContent = list.name;
    row.addEventListener('click', (e)=>{
      if(e.target.closest('.lr-del') || e.target.closest('.lr-move')) return;
      showDetail(list.id);
    });
    const [upBtn, downBtn] = row.querySelectorAll('.lr-move');
    upBtn.addEventListener('click', (e)=>{
      e.stopPropagation();
      if(idx>0){
        [state.lists[idx-1], state.lists[idx]] = [state.lists[idx], state.lists[idx-1]];
        save(); renderLists();
      }
    });
    downBtn.addEventListener('click', (e)=>{
      e.stopPropagation();
      if(idx<state.lists.length-1){
        [state.lists[idx+1], state.lists[idx]] = [state.lists[idx], state.lists[idx+1]];
        save(); renderLists();
      }
    });
    row.querySelector('.lr-del').addEventListener('click', (e)=>{
      e.stopPropagation();
      const restore = takeOut(state.lists, list.id);
      save(); renderLists();
      offerUndo(list.name, restore);
    });
    listsContainer.appendChild(row);
  });
}

// 編集中(キーボード表示中)に「追加」系ボタンをタップした場合、
// 1回目のタップはキーボードを閉じるだけにして、誤操作での追加を防ぐ
function guardAddClick(e){
  const active = document.activeElement;
  const isEditing = active && ((active.classList && active.classList.contains('node-name')) || active === detailTitle);
  if(isEditing){
    active.blur();
    e.preventDefault();
    e.stopImmediatePropagation(); // 同じ要素の他のリスナー(実際の追加処理)も止める
  }
}
document.getElementById('btn-new-list').addEventListener('click', guardAddClick, true);
document.getElementById('btn-add-root-item').addEventListener('click', guardAddClick, true);

document.getElementById('btn-new-list').addEventListener('click', ()=>{
  const color = LIST_COLORS[state.lists.length % LIST_COLORS.length];
  const list = { id:uid(), name:'', color, filter:'all', mode:'edit', items:[] };
  state.lists.push(list);
  save();
  showDetail(list.id, true); // 作成直後にタイトルへフォーカスして即入力できるようにする
});

document.getElementById('btn-back').addEventListener('click', showLists);

document.getElementById('btn-show-tutorial').addEventListener('click', ()=>{
  state.lists.push(buildTutorialList());
  save(); renderLists();
});

// ===== 編集モード / チェックモードの切り替え =====
document.getElementById('btn-toggle-mode').addEventListener('click', ()=>{
  const list = findList(state.currentListId);
  if(!list) return;
  list.mode = (list.mode === 'check') ? 'edit' : 'check';
  selectedNodeId = null; // モード切替時は選択状態をリセットしておく
  save(); renderDetail();
});

// ===== テンプレート機能 =====
const templatePicker = document.getElementById('template-picker');

document.getElementById('btn-save-template').addEventListener('click', ()=>{
  commitEditing();
  const list = findList(state.currentListId);
  if(!list) return;
  const name = prompt('テンプレート名は?', list.name);
  if(!name) return;
  const tmpl = { id:uid(), name, items: list.items.map(cloneNodeFresh) };
  state.templates.push(tmpl);
  save();
  alert(`「${name}」をテンプレートとして保存したよ。リスト一覧の「📄 テンプレートから作る」から使えるぞ。`);
});

document.getElementById('btn-new-from-template').addEventListener('click', ()=>{
  renderTemplatePicker();
  templatePicker.classList.remove('hidden');
});

function renderTemplatePicker(){
  templatePicker.innerHTML = '';
  if(state.templates.length===0){
    templatePicker.innerHTML = '<div class="empty-hint">まだテンプレートがないよ。リストの詳細画面右上「📄 保存」で登録できるよ。</div>';
  }else{
    state.templates.forEach(tmpl=>{
      const row = document.createElement('div');
      row.className = 'list-row';
      row.innerHTML = `
        <span class="list-icon" style="background:#8E8E93">📄</span>
        <span class="lr-name"></span>
        <button class="lr-del" title="テンプレートを削除">🗑</button>
        <span class="lr-chevron">›</span>
      `;
      row.querySelector('.lr-name').textContent = tmpl.name;
      row.addEventListener('click', (e)=>{
        if(e.target.closest('.lr-del')) return;
        createListFromTemplate(tmpl);
      });
      row.querySelector('.lr-del').addEventListener('click', (e)=>{
        e.stopPropagation();
        const restore = takeOut(state.templates, tmpl.id);
        save(); renderTemplatePicker();
        offerUndo(tmpl.name, restore);
      });
      templatePicker.appendChild(row);
    });
  }
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'btn-ghost btn-ghost-full';
  cancelBtn.textContent = 'キャンセル';
  cancelBtn.addEventListener('click', ()=> templatePicker.classList.add('hidden'));
  templatePicker.appendChild(cancelBtn);
}

function createListFromTemplate(tmpl){
  const color = LIST_COLORS[state.lists.length % LIST_COLORS.length];
  const list = { id:uid(), name:tmpl.name, color, filter:'all', mode:'edit', items: tmpl.items.map(cloneNodeFresh) };
  state.lists.push(list);
  templatePicker.classList.add('hidden');
  save();
  showDetail(list.id);
}

// タイトル(リスト名)のインライン編集
detailTitle.addEventListener('blur', ()=>{
  const list = findList(state.currentListId);
  if(!list) return;
  const val = detailTitle.textContent.trim();
  list.name = val || '無題のリスト';
  detailTitle.textContent = list.name;
  save();
  renderLists(); // 一覧側の名前も更新しておく
});
detailTitle.addEventListener('keydown', (e)=>{
  if(e.key === 'Enter'){ e.preventDefault(); detailTitle.blur(); }
});

// ===== 詳細画面 描画 =====
function renderDetail(){
  commitEditing();
  const list = findList(state.currentListId);
  if(!list){ showLists(); return; }
  detailTitle.textContent = list.name;

  const isCheckMode = list.mode === 'check';
  viewDetail.classList.toggle('check-mode', isCheckMode);
  detailTitle.contentEditable = isCheckMode ? 'false' : 'true';
  const toggleModeBtn = document.getElementById('btn-toggle-mode');
  toggleModeBtn.textContent = isCheckMode ? '✏️ 編集する' : '🔒 チェックのみ';
  toggleModeBtn.title = isCheckMode ? '編集モードに戻す' : 'チェックと開閉だけできるモードにする';

  document.querySelectorAll('.seg-btn').forEach(btn=>{
    btn.classList.toggle('active', btn.dataset.filter === list.filter);
  });

  const {total, checked} = countAll(list.items);
  const pct = total===0 ? 0 : Math.round(checked/total*100);
  progressFill.style.width = pct + '%';
  progressLabel.textContent = `${checked}/${total}`;

  treeRoot.innerHTML = '';
  const visibleRoots = list.items.filter(n => list.filter!=='unchecked' || nodeHasVisibleDescendant(n));
  if(visibleRoots.length===0){
    treeRoot.innerHTML = `<div class="empty-hint">${list.items.length===0 ? 'まだ項目がないよ。下のボタンから追加しよう。' : '未チェックの項目はないよ。'}</div>`;
  }else{
    visibleRoots.forEach((node, i)=>{
      const el = renderNode(node, list, 0, isCheckMode);
      if(i === visibleRoots.length-1) markLastInGroup(el);
      treeRoot.appendChild(el);
    });
  }
}

// カード内の最後の行だけ罫線を消すための印付け(区切り線を「グループ内だけ」に見せる)
function markLastInGroup(nodeEl){
  nodeEl.classList.add('last-in-group');
}

function renderNode(node, list, depth, isCheckMode){
  const wrap = document.createElement('div');
  wrap.className = 'node';
  // 深い階層でも名前の幅が残るよう、5階層目からは字下げを小さくする
  wrap.style.setProperty('--indent', `${14 + 20*Math.min(depth,3) + 8*Math.max(depth-3,0)}px`);
  wrap.dataset.id = node.id;

  const row = document.createElement('div');
  row.className = 'node-row' + (node.checked ? ' checked' : '') + (node.id === selectedNodeId ? ' selected' : '');

  const hasChildren = node.children.length>0;

  row.innerHTML = `
    ${hasChildren ? `<button class="node-toggle-collapse">${node.collapsed?'▶':'▼'}</button>` : '<span style="width:34px;flex-shrink:0"></span>'}
    <button class="check-circle${node.checked?' checked':''}" aria-label="チェック"></button>
    <span class="node-name" contenteditable="${isCheckMode ? 'false' : 'true'}" spellcheck="false" data-placeholder="新規項目"></span>
    ${hasChildren ? `<span class="node-count"></span>` : ''}
    <button class="act-del danger" title="削除">🗑</button>
  `;
  row.querySelector('.node-name').textContent = node.name;

  // タップでこの項目を選択状態にする(選択中の項目だけ下に操作ボタンを出す/チェックモードでは無効)
  if(!isCheckMode){
    row.addEventListener('click', ()=> selectNode(list, node, wrap));
  }

  if(hasChildren){
    const {total, checked} = countDirect(node);
    row.querySelector('.node-count').textContent = `${checked}/${total}`;
    row.querySelector('.node-toggle-collapse').addEventListener('click', (e)=>{
      e.stopPropagation();
      node.collapsed = !node.collapsed;
      save(); renderDetail();
    });
  }

  // チェックの切り替え(子階層へは強制的に、親階層へは「全部揃ったか」で連動する)
  const toggleCheck = ()=>{
    commitEditing();
    if(!locate(list, node.id)) return; // 空の新規項目は、入力を終えた時点で消えている
    setCheckedRecursive(node, !node.checked);
    syncCheckedUpward(list, node.id);
    if(!isCheckMode) selectedNodeId = node.id;
    save(); renderDetail();
  };
  row.querySelector('.check-circle').addEventListener('click', (e)=>{
    e.stopPropagation(); // 描き直す前の古い行で選択処理が動くのを防ぐ
    toggleCheck();
  });

  // 項目名のインライン編集(チェックモードでは編集の代わりにチェック切り替えにする)
  const nameEl = row.querySelector('.node-name');
  if(isCheckMode){
    nameEl.addEventListener('click', toggleCheck);
  }else{
    nameEl.addEventListener('blur', ()=>{
      if(!locate(list, node.id)) return; // すでに消した項目
      const val = nameEl.textContent.trim();
      if(!val && drafts.has(node.id)){ discardDraft(list, node, wrap); return; }
      if(val){ node.name = val; drafts.delete(node.id); }
      nameEl.textContent = node.name;
      save();
    });
    nameEl.addEventListener('keydown', (e)=>{
      if(e.key !== 'Enter') return;
      if(e.isComposing || e.keyCode === 229) return; // 日本語変換を確定するEnter(Safariは229で届く)
      e.preventDefault();
      if(nameEl.textContent.trim()) addSiblingAfter(list, node);
      else nameEl.blur();
    });
  }

  row.querySelector('.act-del').addEventListener('click', (e)=>{
    e.stopPropagation(); // 消した項目を選択状態にしない
    commitEditing();
    const loc = locate(list, node.id);
    if(!loc) return; // 空の新規項目は、入力を終えた時点で消えている
    const { arr, parent } = loc;
    const restore = takeOut(arr, node.id);
    if(parent) syncCheckedUpward(list, parent.id);
    save(); renderDetail();
    offerUndo(node.name, ()=>{
      restore();
      if(parent) syncCheckedUpward(list, parent.id);
    });
  });

  wrap.appendChild(row);

  if(!isCheckMode && node.id === selectedNodeId) wrap.appendChild(buildToolsRow(node, list));

  if(hasChildren && !node.collapsed){
    const childWrap = document.createElement('div');
    childWrap.className = 'node-children';
    childWrap.dataset.parentId = node.id;
    const visibleChildren = node.children.filter(c => list.filter!=='unchecked' || nodeHasVisibleDescendant(c));
    visibleChildren.forEach((child, i)=>{
      const el = renderNode(child, list, depth+1, isCheckMode);
      if(i === visibleChildren.length-1) markLastInGroup(el);
      childWrap.appendChild(el);
    });
    wrap.appendChild(childWrap);
  }

  return wrap;
}

// 移動・階層操作・追加のボタン(選択中の項目だけに出す)
function buildToolsRow(node, list){
  const loc = locate(list, node.id);
  const canUp = loc.idx > 0;
  const canDown = loc.idx < loc.arr.length - 1;
  const canOutdent = loc.parent !== null; // ルート直下なら上の階層はない
  const canIndent = loc.idx > 0; // 直前の兄弟がいないと子にできない

  const toolsrow = document.createElement('div');
  toolsrow.className = 'node-toolsrow';
  toolsrow.innerHTML = `
    <button class="tool-btn act-up" title="上へ移動" ${canUp?'':'disabled'}>↑</button>
    <button class="tool-btn act-down" title="下へ移動" ${canDown?'':'disabled'}>↓</button>
    <button class="tool-btn act-outdent" title="上の階層へ移動" ${canOutdent?'':'disabled'}>⇤</button>
    <button class="tool-btn act-indent" title="ひとつ上の項目の子にする" ${canIndent?'':'disabled'}>⇥</button>
    <span class="tool-sep"></span>
    <button class="tool-btn tool-btn-text act-add-sibling" title="同じ階層に項目を追加">＋同階層</button>
    <button class="tool-btn tool-btn-text act-add-child" title="子項目として追加">＋子項目</button>
  `;

  // 入力中の名前を確定してから動かす。空の新規項目なら確定の時点で消えるので、何もしない
  const onMove = (selector, move)=>{
    toolsrow.querySelector(selector).addEventListener('click', ()=>{
      commitEditing();
      const l = locate(list, node.id);
      if(!l) return;
      move(l);
      save(); renderDetail();
    });
  };
  onMove('.act-up', l=>{
    if(l.idx > 0) [l.arr[l.idx-1], l.arr[l.idx]] = [l.arr[l.idx], l.arr[l.idx-1]];
  });
  onMove('.act-down', l=>{
    if(l.idx < l.arr.length-1) [l.arr[l.idx+1], l.arr[l.idx]] = [l.arr[l.idx], l.arr[l.idx+1]];
  });
  onMove('.act-outdent', l=>{
    if(!l.parent) return; // すでにルート直下
    const grand = locate(list, l.parent.id);
    l.arr.splice(l.idx, 1);
    grand.arr.splice(grand.idx+1, 0, node);
    syncCheckedUpward(list, l.parent.id);
  });
  onMove('.act-indent', l=>{
    if(l.idx === 0) return; // 直前の兄弟がいない
    const prevSibling = l.arr[l.idx-1];
    l.arr.splice(l.idx, 1);
    prevSibling.children.push(node);
    prevSibling.collapsed = false;
    syncCheckedUpward(list, prevSibling.id);
  });

  const addSiblingBtn = toolsrow.querySelector('.act-add-sibling');
  addSiblingBtn.addEventListener('click', guardAddClick, true);
  addSiblingBtn.addEventListener('click', ()=> addSiblingAfter(list, node));

  const addChildBtn = toolsrow.querySelector('.act-add-child');
  addChildBtn.addEventListener('click', guardAddClick, true);
  addChildBtn.addEventListener('click', ()=>{
    node.collapsed = false;
    addDraft(list, node.children, node.children.length, node);
  });

  return toolsrow;
}

// iPhoneのキーボードを閉じさせないため、操作の処理の中で(待たずに)フォーカスを移す
function focusNodeName(nodeId){
  const el = treeRoot.querySelector(`[data-id="${nodeId}"] > .node-row > .node-name`);
  if(el){
    el.focus();
    document.execCommand('selectAll', false, null);
  }
}

document.getElementById('btn-add-root-item').addEventListener('click', ()=>{
  const list = findList(state.currentListId);
  addDraft(list, list.items, list.items.length, null);
});

document.querySelectorAll('.seg-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    const list = findList(state.currentListId);
    list.filter = btn.dataset.filter;
    save(); renderDetail();
  });
});

document.getElementById('btn-check-all-list').addEventListener('click', ()=>{
  commitEditing();
  const list = findList(state.currentListId);
  list.items.forEach(n => setCheckedRecursive(n, true));
  save(); renderDetail();
});
document.getElementById('btn-uncheck-all-list').addEventListener('click', ()=>{
  commitEditing();
  const list = findList(state.currentListId);
  list.items.forEach(n => setCheckedRecursive(n, false));
  save(); renderDetail();
});

// ===== 書き出し / 読み込み =====
document.getElementById('btn-export').addEventListener('click', exportState);

const importDialog = document.getElementById('import-dialog');
let pendingImport = null; // 検査が済み、追加か上書きかの選択を待っているデータ

document.getElementById('file-import').addEventListener('change', async (e)=>{
  const file = e.target.files[0];
  if(!file) return;
  try{
    pendingImport = normalizeData(JSON.parse(await file.text()));
    importDialog.showModal();
  }catch(err){
    alert('読み込みに失敗したよ。今のデータはそのままだよ: ' + err.message);
  }
  e.target.value = ''; // 同じファイルを続けて選べるようにする
});

function finishImport(apply){
  apply(state, pendingImport);
  clearUndo(); // リストの配列が入れ替わるので、前の削除はもう戻せない
  importDialog.close();
  save(); showLists();
}
document.getElementById('btn-import-append').addEventListener('click', ()=> finishImport(appendImport));
document.getElementById('btn-import-overwrite').addEventListener('click', ()=>{
  if(confirm('今のリストを全部消して置き換える?')) finishImport(overwriteImport);
});
document.getElementById('btn-import-cancel').addEventListener('click', ()=> importDialog.close());

// ===== Service Worker 登録 =====
if('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  });
}

// ===== 初期表示 =====
const versionEl = document.getElementById('app-version');
if(versionEl) versionEl.textContent = APP_VERSION;
showStartupNotice();
showLists();
