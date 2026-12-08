// 원고 목록과 편집 화면
import * as db from './db.js?v=26';
import { sanitize, toElement, spokenText, textToHtml } from './doc.js?v=26';
import { countChars, formatTime, similarity } from './core.js?v=26';
import { settings, saveSettings } from './settings.js?v=26';
import { openPrompter, getTake, pausePrompter, closePrompter } from './prompter.js?v=26';
import { initRetone } from './retone.js?v=26';
import { initAdlib } from './adlibui.js?v=26';
import { initDict } from './dict.js?v=26';
import { createRecognizer, voiceSupported, voiceLog } from './voice.js?v=26';
import { initAssistant } from './assistant.js?v=26';
import { initNet } from './net.js?v=26';
import { fileText } from './filetext.js?v=26';

const $ = (id) => document.getElementById(id);
const editor = $('editor');
let scripts = [];
let current = null;
let saveTimer = null;
let adlib = null;

const SAMPLE = '<h2 class="mk">인트로</h2><div>안녕하세요. 이 원고는 <b>연습용</b>입니다. <span style="color: rgb(255, 216, 77);">시작 버튼</span>을 누르고 천천히 읽어 보세요.</div><div>[카메라를 보며 미소]</div><div>말하는 속도에 맞춰 글이 따라 올라오는지 확인합니다.</div><h2 class="mk">본론</h2><div>음성 인식이 어려우면 넘김 방식을 혼합이나 수동으로 바꾸면 됩니다.</div><div>화면을 손가락으로 밀면 원하는 위치로 옮길 수 있습니다.</div><h2 class="mk">마무리</h2><div>끝까지 읽어 주셔서 감사합니다. 다음 영상에서 만나요.</div>';

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ── 저장 ──
function scheduleSave() {
  if (!current) return;
  $('saved').textContent = '저장 중…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 600);
  refreshMeta();
}

async function save() {
  if (!current || saveTimer === null) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  current.title = $('title').value.trim() || '제목 없음';
  current.html = sanitize(editor.innerHTML);
  current.updated = Date.now();
  try {
    await db.put('scripts', current);
    $('saved').textContent = '저장됨';
  } catch (e) {
    $('saved').textContent = `저장 실패: ${e?.message || e} (백업 저장을 눌러 주세요)`;
  }
  renderList();
}

// ── 목록: 고정 · 정렬 · 폴더 · 태그 · 검색 ──
const pref = (k, d) => { try { return localStorage.getItem(`maltara-${k}`) ?? d; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem(`maltara-${k}`, v); } catch { /* 이번만 적용 */ } };
let listSort = pref('sort', 'manual');
let listView = pref('view', '');
let listQuery = '';
let collapsed = new Set();
try { collapsed = new Set(JSON.parse(pref('collapsed', '[]'))); } catch { /* 모두 펼침 */ }

const cmpText = (a, b) => a.localeCompare(b, 'ko', { numeric: true, sensitivity: 'base' }); // 숫자 → 영문 → 한글, 숫자는 크기순
const byOrder = (a, b) => a.order - b.order;
const SORTERS = { manual: byOrder, recent: (a, b) => b.updated - a.updated, name: (a, b) => cmpText(a.title, b.title) };
const tagsOf = (s) => s.tags || [];
const folderNames = () => [...new Set(scripts.map((s) => s.folder).filter(Boolean))].sort(cmpText);
const tagNames = () => [...new Set(scripts.flatMap(tagsOf))].sort(cmpText);
const rank = (s) => (s.pinned ? 0 : 1);
const sortScripts = () => scripts.sort((a, b) => rank(a) - rank(b) || byOrder(a, b));
const topOrder = () => Math.min(0, ...scripts.map((s) => s.order)) - 1;
function ensureOrder() { // 순서가 없던 옛 원고는 최근에 고친 것부터
  if (scripts.every((s) => Number.isFinite(s.order))) return;
  [...scripts].sort((a, b) => b.updated - a.updated).forEach((s, i) => { s.order = i; });
}
async function applyOrder(list) {
  scripts = list;
  for (const [i, s] of list.entries()) {
    if (s.order === i) continue;
    s.order = i;
    await db.put('scripts', s).catch(() => {});
  }
  renderList();
}

// 끌어서 순서를 바꾸거나(직접 순서일 때), 폴더·고정 묶음 제목 위에 놓아 옮긴다
function startDrag(e, li) {
  e.preventDefault();
  const ul = $('list');
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 없어도 문서 전체에서 따라간다 */ }
  li.classList.add('drag');
  // 손가락을 따라다니는 복사본: 끌려가는 모습이 보이게 한다
  const box = li.getBoundingClientRect();
  const ghost = li.cloneNode(true);
  ghost.classList.add('ghost');
  Object.assign(ghost.style, { width: `${box.width}px`, left: `${box.left}px`, top: `${box.top}px` });
  document.body.append(ghost);
  const follow = (cx, cy) => { ghost.style.transform = `translate(${cx - e.clientX + 6}px, ${cy - e.clientY - 4}px) scale(1.03)`; };
  follow(e.clientX, e.clientY);
  let target = null, y = e.clientY;
  const clearDrop = () => ul.querySelectorAll('.fh.drop').forEach((x) => x.classList.remove('drop'));
  const scroller = setInterval(() => { // 목록 가장자리로 가져가면 저절로 넘어간다
    const r = ul.getBoundingClientRect();
    if (y < r.top + 36) ul.scrollTop -= 10; else if (y > r.bottom - 36) ul.scrollTop += 10;
  }, 16);
  const move = (ev) => {
    y = ev.clientY;
    follow(ev.clientX, ev.clientY);
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('#list li');
    clearDrop();
    target = null;
    if (!over || over === li) return;
    if (over.classList.contains('fh')) { over.classList.add('drop'); target = over.dataset.key; return; }
    if (!over.dataset.id) return;
    if (listSort !== 'manual') { // 직접 순서를 바꾸려는 것이니 정렬을 '직접 정한 순서'로 바꾼다
      listSort = 'manual';
      setPref('sort', listSort);
      $('listSort').value = listSort;
      $('list').dataset.sort = listSort;
    }
    const r = over.getBoundingClientRect();
    if (ev.clientY < r.top + r.height / 2) ul.insertBefore(li, over); else over.after(li);
  };
  const end = async () => {
    clearInterval(scroller);
    for (const [name, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) document.removeEventListener(name, fn);
    li.classList.remove('drag');
    const head = target ? ul.querySelector('.fh.drop') : null;
    clearDrop();
    if (head) { // 폴더 제목으로 빨려 들어가는 모습
      const h = head.getBoundingClientRect();
      ghost.style.transition = 'transform .22s ease-in, opacity .22s ease-in';
      ghost.style.transform = `translate(${h.left - box.left + 12}px, ${h.top - box.top}px) scale(.35)`;
      ghost.style.opacity = '0';
      await new Promise((r) => setTimeout(r, 230));
    } else if (!target) {
      ghost.style.transition = 'opacity .12s';
      ghost.style.opacity = '0';
    }
    ghost.remove();
    const byId = new Map(scripts.map((x) => [x.id, x]));
    const mine = byId.get(li.dataset.id);
    if (target && mine) { // 묶음 제목에 놓음: 그 폴더로 (고정 묶음이면 고정)
      if (target === 'pin') mine.pinned = true;
      else { mine.pinned = false; mine.folder = target.startsWith('f:') ? target.slice(2) : undefined; }
      await db.put('scripts', mine).catch(() => {});
      renderList();
      return;
    }
    if (listSort !== 'manual') { renderList(); return; }
    const ids = [...ul.children].filter((x) => x.dataset.id).map((x) => x.dataset.id);
    // 보이는 원고들이 차지하던 자리에 새 순서로 다시 넣는다 (보이지 않는 원고는 그대로)
    const shownIds = new Set(ids);
    let k = 0;
    await applyOrder([...scripts].sort(byOrder).map((x) => (shownIds.has(x.id) ? byId.get(ids[k++]) : x)));
  };
  for (const [name, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) document.addEventListener(name, fn);
}

function renderViewOptions() {
  const options = [new Option('모든 원고', '')];
  for (const f of folderNames()) options.push(new Option(`📁 ${f}`, `f:${f}`));
  if (scripts.some((s) => !s.folder) && folderNames().length) options.push(new Option('📁 폴더 없음', 'n:'));
  for (const t of tagNames()) options.push(new Option(`# ${t}`, `t:${t}`));
  if (!options.some((o) => o.value === listView)) listView = '';
  $('listView').replaceChildren(...options);
  $('listView').value = listView;
}

const inView = (s) => {
  if (listView.startsWith('f:') && s.folder !== listView.slice(2)) return false;
  if (listView === 'n:' && s.folder) return false;
  if (listView.startsWith('t:') && !tagsOf(s).includes(listView.slice(2))) return false;
  const q = listQuery.trim().toLowerCase();
  return !q || `${s.title} ${s.folder || ''} ${tagsOf(s).join(' ')}`.toLowerCase().includes(q);
};

// 왼쪽으로 밀면 삭제 버튼이 나타난다 (손가락·펜만. 누를 때까지 지워지지 않는다)
let swiped = null; // 지금 열려 있는 줄
const SWIPE = 84;
function closeSwipe() { if (swiped) { swiped.style.transform = ''; swiped = null; } }
document.addEventListener('pointerdown', (e) => { if (swiped && !swiped.parentElement.contains(e.target)) closeSwipe(); });
function enableSwipe(rw) {
  let x0 = 0, y0 = 0, base = 0, moving = false, moved = false;
  rw.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.target.closest('.grip')) return;
    x0 = e.clientX; y0 = e.clientY; moving = false; moved = false;
    base = swiped === rw ? -SWIPE : 0;
  });
  rw.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || !(e.buttons || e.pressure)) return;
    const dx = e.clientX - x0, dy = e.clientY - y0;
    if (!moving && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      moving = true;
      if (swiped && swiped !== rw) closeSwipe();
      rw.style.transition = 'none';
    }
    if (!moving) return;
    moved = true;
    rw.style.transform = `translateX(${Math.max(-SWIPE - 24, Math.min(0, base + dx))}px)`;
  });
  const up = (e) => {
    if (!moving) return;
    moving = false;
    rw.style.transition = '';
    const open = Number.parseFloat(rw.style.transform.replace(/[^-\d.]/g, '')) < -SWIPE / 2;
    rw.style.transform = open ? `translateX(-${SWIPE}px)` : '';
    swiped = open ? rw : (swiped === rw ? null : swiped);
  };
  rw.addEventListener('pointerup', up);
  rw.addEventListener('pointercancel', up);
  // 밀고 난 뒤 손을 뗄 때 생기는 눌림은 무시한다
  rw.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
}

function listItem(s) {
  const li = document.createElement('li');
  li.dataset.id = s.id;
  if (s.pinned) li.classList.add('pin');
  const rw = document.createElement('div');
  rw.className = 'rw';
  const grip = Object.assign(document.createElement('button'), { className: 'grip', textContent: '☰', title: '끌어서 순서·폴더 바꾸기' });
  grip.setAttribute('aria-label', '끌어서 순서·폴더 바꾸기');
  grip.onpointerdown = (e) => startDrag(e, li);
  const b = document.createElement('button');
  b.className = `t${s === current ? ' on' : ''}`;
  const name = document.createElement('span');
  name.className = 'nm';
  name.textContent = (s.pinned ? '📌 ' : '') + s.title;
  const small = document.createElement('small');
  small.textContent = new Date(s.updated).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
  b.append(name, small);
  if (tagsOf(s).length) {
    const tg = document.createElement('small');
    tg.className = 'tg';
    tg.textContent = tagsOf(s).map((t) => `#${t}`).join(' ');
    b.append(tg);
  }
  b.onclick = () => select(s);
  const more = Object.assign(document.createElement('button'), { className: 'more', textContent: '⋯', title: '메뉴' });
  more.setAttribute('aria-label', `${s.title} 메뉴`);
  more.onclick = () => openMenu(s);
  li.oncontextmenu = (e) => { e.preventDefault(); openMenu(s); };
  rw.append(grip, b, more);
  const del = Object.assign(document.createElement('button'), { className: 'swdel', textContent: '삭제' });
  del.setAttribute('aria-label', `${s.title} 삭제`);
  del.onclick = () => { swiped = null; removeScript(s); };
  li.append(del, rw);
  enableSwipe(rw);
  return li;
}

function listHead(label, key, n) {
  const li = document.createElement('li');
  li.className = 'fh';
  li.dataset.key = key;
  const b = document.createElement('button');
  b.textContent = `${collapsed.has(key) ? '▸' : '▾'} ${label} (${n})`;
  b.onclick = () => {
    if (!collapsed.delete(key)) collapsed.add(key);
    setPref('collapsed', JSON.stringify([...collapsed]));
    renderList();
  };
  li.append(b);
  return li;
}

function renderList() {
  renderViewOptions();
  $('list').dataset.sort = listSort;
  const shown = scripts.filter(inView).sort(SORTERS[listSort] || byOrder);
  const nodes = [];
  if (listView || listQuery.trim()) {
    nodes.push(...[...shown.filter((s) => s.pinned), ...shown.filter((s) => !s.pinned)].map(listItem));
  } else {
    const pinned = shown.filter((s) => s.pinned);
    const rest = shown.filter((s) => !s.pinned);
    const loose = rest.filter((s) => !s.folder);
    const heads = pinned.length || folderNames().length;
    const put = (label, key, items) => {
      if (!items.length) return;
      if (heads) nodes.push(listHead(label, key, items.length));
      if (!heads || !collapsed.has(key)) nodes.push(...items.map(listItem));
    };
    put('📌 고정', 'pin', pinned);
    put(folderNames().length ? '폴더 없음' : '그 밖의 원고', 'none', loose);
    for (const f of folderNames()) put(`📁 ${f}`, `f:${f}`, rest.filter((s) => s.folder === f));
  }
  if (!nodes.length) {
    const li = document.createElement('li');
    li.className = 'dim';
    li.textContent = scripts.length ? '조건에 맞는 원고가 없습니다.' : '';
    nodes.push(li);
  }
  $('list').replaceChildren(...nodes);
}

$('listSort').onchange = (e) => { listSort = e.target.value; setPref('sort', listSort); renderList(); };
$('listView').onchange = (e) => { listView = e.target.value; setPref('view', listView); renderList(); };
$('listFind').oninput = (e) => { listQuery = e.target.value; renderList(); };
$('listSort').value = listSort;

// ── 원고 메뉴: 고정, 이름, 폴더, 태그, 복제, 순서, TXT 저장, 삭제 ──
let menuFor = null;
let delArmed = false;
const menuClose = () => $('menuDlg').close();
const parseTags = (v) => [...new Set(v.split(/[,\s]+/).map((t) => t.replace(/^#+/, '').trim()).filter(Boolean))];
function openMenu(s) {
  menuFor = s;
  delArmed = false;
  $('menuTitle').textContent = s.title;
  $('menuName').value = s.title;
  $('menuPin').textContent = s.pinned ? '📌 고정 해제' : '📌 상단에 고정';
  $('menuFolder').value = s.folder || '';
  $('folderNames').replaceChildren(...folderNames().map((f) => new Option(f)));
  $('menuTags').value = tagsOf(s).join(' ');
  $('menuDel').textContent = '삭제';
  $('menuStatus').textContent = '';
  $('menuDlg').showModal();
}
let toastTimer = null;
let undoItem = null;
const UNDO_SECONDS = 20;
function hideUndo() { clearInterval(toastTimer); $('toast').hidden = true; undoItem = null; }
function showUndo(snap) { // 남은 시간을 단추에 세어 보여 준다
  undoItem = snap;
  $('toastMsg').textContent = `'${snap.title}' 원고를 삭제했습니다`;
  let left = UNDO_SECONDS;
  const draw = () => { $('toastUndo').textContent = `되돌리기 (${left}초)`; };
  draw();
  $('toast').hidden = false;
  clearInterval(toastTimer);
  toastTimer = setInterval(() => { if (--left <= 0) hideUndo(); else draw(); }, 1000);
}
$('toastNow').onclick = hideUndo; // 기다리지 않고 바로 확정
$('toastUndo').onclick = async () => {
  const s = undoItem;
  if (!s) return;
  hideUndo();
  await db.put('scripts', s);
  scripts.push(s);
  renderList();
};
// 목록의 그 줄이 왼쪽으로 미끄러져 나가며 접힌다 (어느 원고가 지워지는지 보이게)
function slideOut(id) {
  const li = [...$('list').children].find((x) => x.dataset.id === id);
  if (!li || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  const rw = li.querySelector('.rw');
  li.style.height = `${li.offsetHeight}px`;
  li.style.transition = 'height .22s ease .16s, margin .22s ease .16s, opacity .2s ease .16s';
  if (rw) { rw.style.transition = 'transform .24s ease-in'; rw.style.transform = 'translateX(-110%)'; }
  requestAnimationFrame(() => { li.style.height = '0'; li.style.marginBottom = '0'; li.style.opacity = '0'; });
  return new Promise((r) => setTimeout(r, 420));
}
async function removeScript(s) {
  const snap = { ...s }; // 바로 되돌릴 수 있게 지우기 전 모습을 둔다 (고치던 내용 포함)
  if (s === current) {
    clearTimeout(saveTimer);
    saveTimer = null;
    snap.html = sanitize(editor.innerHTML);
    snap.title = $('title').value.trim() || s.title;
  }
  await slideOut(s.id); // 왼쪽으로 밀려 사라지는 모습을 먼저 보여 준다
  await db.remove('scripts', s.id);
  scripts = scripts.filter((x) => x !== s);
  showUndo(snap);
  if (s !== current) { renderList(); return; }
  current = null;
  if (scripts.length) { sortScripts(); await select(scripts[0]); } else await create();
}
const update = async (fields) => { // 메뉴에서 바꾼 값을 저장하고 목록을 다시 그린다
  Object.assign(menuFor, fields);
  await db.put('scripts', menuFor).catch(() => {});
  renderList();
};
$('menuRename').onclick = async () => {
  const name = $('menuName').value.trim();
  if (!menuFor || !name) { $('menuStatus').textContent = '이름을 입력해 주세요.'; return; }
  if (menuFor === current) $('title').value = name;
  await update({ title: name });
  menuClose();
};
$('menuName').onkeydown = (e) => { if (e.key === 'Enter') $('menuRename').click(); };
$('menuPin').onclick = async () => { await update({ pinned: !menuFor.pinned }); menuClose(); };
$('menuFolderSet').onclick = async () => {
  const f = $('menuFolder').value.trim();
  await update({ folder: f || undefined });
  menuClose();
};
$('menuFolder').onkeydown = (e) => { if (e.key === 'Enter') $('menuFolderSet').click(); };
$('menuTagsSet').onclick = async () => { await update({ tags: parseTags($('menuTags').value) }); menuClose(); };
$('menuTags').onkeydown = (e) => { if (e.key === 'Enter') $('menuTagsSet').click(); };
$('menuDup').onclick = async () => {
  const from = menuFor;
  const copy = { id: newId(), title: `${from.title} (복사)`, html: sanitize(from === current ? editor.innerHTML : from.html), updated: Date.now(), order: from.order + 0.5, pinned: from.pinned, folder: from.folder, tags: [...tagsOf(from)] };
  await db.put('scripts', copy);
  scripts.push(copy);
  await applyOrder([...scripts].sort(byOrder));
  menuClose();
  await select(copy);
};
$('menuTxt').onclick = () => {
  const s = menuFor;
  saveFile(`${s.title}.txt`, spokenText(s === current ? editor : toElement(s.html)), 'text/plain');
  menuClose();
};
const move = (d) => async () => {
  const full = [...scripts].sort(byOrder);
  const same = full.filter((x) => !!x.pinned === !!menuFor.pinned && (x.folder || '') === (menuFor.folder || ''));
  const other = same[same.indexOf(menuFor) + d];
  if (!other) { $('menuStatus').textContent = d < 0 ? '이미 맨 위입니다.' : '이미 맨 아래입니다.'; return; }
  const a = full.indexOf(menuFor), b = full.indexOf(other);
  [full[a], full[b]] = [full[b], full[a]];
  listSort = 'manual'; // 직접 순서에서만 보인다
  $('listSort').value = 'manual';
  setPref('sort', 'manual');
  await applyOrder(full);
  $('menuStatus').textContent = '옮겼습니다.';
};
$('menuUp').onclick = move(-1);
$('menuDown').onclick = move(1);
$('menuDel').onclick = async () => {
  if (!delArmed) {
    delArmed = true;
    $('menuDel').textContent = '한 번 더 누르면 삭제합니다';
    $('menuStatus').textContent = '삭제하면 되돌릴 수 없습니다. 필요하면 먼저 TXT나 백업으로 저장해 두세요.';
    return;
  }
  const s = menuFor;
  menuClose();
  await removeScript(s);
};

async function select(s) {
  await save();
  current = s;
  $('title').value = s.title;
  editor.innerHTML = sanitize(s.html);
  $('saved').textContent = '';
  refreshMeta();
  renderList();
}

async function create(title = '새 원고', html = '<div><br></div>') {
  const s = { id: newId(), title, html: sanitize(html), updated: Date.now(), order: topOrder() };
  // 폴더나 태그로 보고 있으면 새 원고도 거기에 넣는다 (그래야 만든 원고가 목록에서 사라지지 않는다)
  if (listView.startsWith('f:')) s.folder = listView.slice(2);
  if (listView.startsWith('t:')) s.tags = [listView.slice(2)];
  await db.put('scripts', s);
  scripts.push(s);
  await select(s);
}

function refreshMeta() {
  adlib?.refresh();
  const chars = countChars(spokenText(editor));
  $('stats').textContent = `읽는 글자 ${chars.toLocaleString()}자 · 예상 ${formatTime((chars / settings.cpm) * 60)} (분당 ${settings.cpm}자)`;
  const options = [new Option('부분 마커로 이동…', '')];
  editor.querySelectorAll('.mk').forEach((m, i) => options.push(new Option(m.textContent || '이름 없음', String(i))));
  $('markers').replaceChildren(...options);
}

// ── 선택 영역 유지 ──
let saved = null;
document.addEventListener('selectionchange', () => {
  const sel = getSelection();
  if (sel.rangeCount && editor.contains(sel.anchorNode) && editor.contains(sel.focusNode)) saved = sel.getRangeAt(0).cloneRange();
});
function restore() {
  editor.focus();
  if (saved && editor.contains(saved.startContainer)) {
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(saved);
  }
}
function format(cmd, value) {
  restore();
  document.execCommand('styleWithCSS', false, true);
  document.execCommand(cmd, false, value);
  const sel = getSelection(); // 연달아 서식을 적용해도 바뀐 선택 영역을 쓴다
  if (sel.rangeCount && editor.contains(sel.anchorNode)) saved = sel.getRangeAt(0).cloneRange();
  scheduleSave();
}

$('toolbar').addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
$('toolbar').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
$('toolbar').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.cmd) format(b.dataset.cmd);
  if (b.dataset.color) format('foreColor', b.dataset.color);
});
$('color').onchange = (e) => format('foreColor', e.target.value);
$('allBtn').onclick = () => {
  const r = document.createRange();
  r.selectNodeContents(editor);
  saved = r;
  restore();
};

$('markBtn').onclick = () => {
  const name = prompt('부분 이름을 입력하세요', '새 부분');
  if (!name?.trim()) return;
  const mk = document.createElement('h2');
  mk.className = 'mk';
  mk.textContent = name.trim();
  // 커서가 있는 문단 앞에 넣는다
  let node = saved && editor.contains(saved.startContainer) ? saved.startContainer : null;
  if (node === editor) node = editor.childNodes[saved.startOffset] || null;
  while (node && node.parentNode !== editor) node = node.parentNode;
  editor.insertBefore(mk, node);
  scheduleSave();
};

$('markers').onchange = (e) => {
  const m = editor.querySelectorAll('.mk')[Number(e.target.value)];
  if (e.target.value !== '' && m) m.scrollIntoView({ block: 'start', behavior: 'smooth' });
  e.target.value = '';
};

editor.addEventListener('input', scheduleSave);
$('title').addEventListener('input', scheduleSave);
// 다른 곳의 서식이 섞이지 않도록 글자만 붙여넣는다
editor.addEventListener('paste', (e) => {
  e.preventDefault();
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
});
editor.addEventListener('drop', (e) => e.preventDefault());

// ── 글꼴 ──
const BASIC_FONTS = [['기본 고딕', 'Apple SD Gothic Neo'], ['명조', 'AppleMyungjo'], ['나눔고딕(설치된 경우)', 'Nanum Gothic'], ['고정폭', 'monospace']];
const userFonts = [];
function renderFonts() {
  $('font').replaceChildren(
    new Option('글꼴 선택…', ''),
    ...BASIC_FONTS.map(([label, value]) => new Option(label, value)),
    ...userFonts.map((n) => new Option(n, n)),
  );
}
async function loadFont(name, data) {
  const face = new FontFace(name, data);
  await face.load();
  document.fonts.add(face);
  if (!userFonts.includes(name)) userFonts.push(name);
}
$('font').onchange = (e) => {
  if (e.target.value) format('fontName', e.target.value);
  e.target.value = '';
};
$('fontUp').onclick = () => $('fontFile').click();
$('fontFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const name = file.name.replace(/\.[^.]+$/, '').replace(/["',;]/g, '');
  try {
    const data = await file.arrayBuffer();
    await loadFont(name, data);
    await db.put('fonts', { name, data });
    renderFonts();
    alert(`'${name}' 글꼴을 추가했습니다. 글을 선택하고 글꼴 목록에서 고르세요.`);
  } catch {
    alert('이 글꼴 파일은 읽을 수 없습니다.');
  }
};

// ── 찾기·바꾸기 ──
function matches() {
  const q = $('find').value.toLowerCase();
  if (!q) return [];
  const nodes = [];
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let text = '';
  let block = null;
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const b = n.parentElement.closest('div,p,h2');
    if (b !== block) { text += '\n'; block = b; } // 문단을 넘는 일치는 막는다
    nodes.push([n, text.length]);
    text += n.textContent;
  }
  const lower = text.toLowerCase();
  const locate = (i, isEnd) => {
    for (let k = nodes.length - 1; k >= 0; k--) {
      const [n, start] = nodes[k];
      if (isEnd ? start < i : start <= i) return [n, i - start];
    }
  };
  const found = [];
  for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, i + q.length)) {
    const r = document.createRange();
    r.setStart(...locate(i, false));
    r.setEnd(...locate(i + q.length, true));
    found.push(r);
  }
  return found;
}
let findAt = -1;
function find(step) {
  const list = matches();
  if (!list.length) { $('findInfo').textContent = '찾는 글이 없습니다'; findAt = -1; return; }
  findAt = findAt < 0 ? (step > 0 ? 0 : list.length - 1) : (findAt + step + list.length) % list.length;
  saved = list[findAt];
  restore();
  saved.startContainer.parentElement.scrollIntoView({ block: 'center' });
  $('findInfo').textContent = `${findAt + 1} / ${list.length}`;
}
function replaceRange(range) {
  saved = range;
  restore();
  const v = $('repl').value;
  document.execCommand(v ? 'insertText' : 'delete', false, v);
}
$('find').oninput = () => { findAt = -1; $('findInfo').textContent = ''; };
$('find').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) find(1); };
$('findNext').onclick = () => find(1);
$('findPrev').onclick = () => find(-1);
$('replOne').onclick = () => {
  const list = matches();
  if (findAt < 0 || !list[findAt]) return find(1);
  replaceRange(list[findAt]);
  findAt -= 1;
  scheduleSave();
  find(1);
};
$('replAll').onclick = () => {
  const list = matches();
  if (!list.length || !confirm(`${list.length}곳을 모두 바꿀까요?`)) return;
  for (let i = list.length - 1; i >= 0; i--) replaceRange(list[i]);
  findAt = -1;
  $('findInfo').textContent = `${list.length}곳을 바꿨습니다`;
  scheduleSave();
};

// ── 파일 ──
async function saveFile(name, text, type) {
  const file = new File([text], name.replace(/[\\/:*?"<>|]/g, '_'), { type });
  // 아이패드에서는 공유 창의 "파일에 저장"으로 OneDrive 폴더를 고를 수 있다
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('txtBtn').onclick = () => saveFile(`${$('title').value || '원고'}.txt`, spokenText(editor), 'text/plain');
$('backupBtn').onclick = () => saveFile(`${$('title').value || '원고'}.json`, JSON.stringify({ app: 'maltara', title: $('title').value, html: sanitize(editor.innerHTML) }), 'application/json');
$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (/\.(docx|hwpx|doc|hwp|pdf)$/i.test(file.name)) {
    try {
      const { title, text } = await fileText(file);
      await create(title, textToHtml(text));
    } catch (err) { alert(err.message); }
    return;
  }
  const text = await file.text();
  if (file.name.toLowerCase().endsWith('.json')) {
    try {
      const d = JSON.parse(text);
      if (d.app !== 'maltara' || typeof d.html !== 'string') throw new Error();
      await create(String(d.title || '불러온 원고'), d.html);
    } catch { alert('이 앱의 백업 파일이 아닙니다.'); }
  } else await create(file.name.replace(/\.txt$/i, ''), textToHtml(text));
};

$('newBtn').onclick = () => create();
adlib = initAdlib({
  script: () => current,
  html: () => sanitize(editor.innerHTML),
  create,
  replace: (html) => {
    editor.innerHTML = sanitize(html);
    scheduleSave();
    editor.querySelector('span[style*="background"]')?.scrollIntoView({ block: 'center' });
  },
  note: (text) => { $('saved').textContent = text; },
});
const retone = initRetone({
  script: () => current,
  html: () => sanitize(editor.innerHTML),
  create,
  replace: (html) => { editor.innerHTML = sanitize(html); scheduleSave(); },
  pause: pausePrompter,
  restart: () => { closePrompter(); start(false); }, // 새 글로 촬영 화면을 다시 연다
});
$('retoneBtn').onclick = () => retone.open();
initAssistant({
  // 여러 편은 1편이 목록 맨 위에 오도록 뒤에서부터 만든다
  createScripts: async (list) => {
    for (const s of [...list].reverse()) {
      await create(s.title, s.html);
      await new Promise((r) => setTimeout(r, 5));
    }
  },
});
$('delBtn').onclick = () => { if (current) openMenu(current); };

// ── 촬영 ──
function caretChars() {
  if (!saved || !editor.contains(saved.startContainer)) return 0;
  const r = document.createRange();
  r.setStart(editor, 0);
  r.setEnd(saved.startContainer, saved.startOffset);
  const el = document.createElement('div');
  el.append(r.cloneContents());
  return countChars(spokenText(el));
}
async function start(fromCaret) {
  const at = fromCaret ? caretChars() : 0;
  editor.blur();
  openPrompter(toElement(editor.innerHTML), at, () => { refreshMeta(); adlib.afterShoot(getTake()); });
  save();
}
$('startBtn').onclick = () => start(false);
$('hereBtn').onclick = () => start(true);

// ── 음성 인식 시험 ──
let test = null;
const log = [];
function report(heard) {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  $('report').textContent = [
    `거리: ${$('dist').value}`,
    `문장 일치도(참고값): ${similarity($('sample').textContent, heard)}%`,
    `인식 기능: ${voiceSupported() ? '있음' : '없음'} / 홈 화면 앱: ${standalone ? '예' : '아니오'} / 보안 주소: ${isSecureContext ? '예' : '아니오'}`,
    `브라우저: ${navigator.userAgent}`,
    ...log.slice(-8),
    `들은 말: ${heard}`,
    '--- 진단 기록 ---',
    ...voiceLog,
  ].join('\n');
}
$('testBtn').onclick = () => { log.length = 0; $('heard').textContent = ''; $('testState').textContent = '대기 중'; report(''); $('testDlg').showModal(); };
$('testStart').onclick = () => {
  test?.stop();
  log.length = 0;
  const t0 = performance.now();
  test = createRecognizer({
    onText: (recent, total) => { $('heard').textContent = total; report(total); },
    onState: (msg) => {
      $('testState').textContent = msg;
      log.push(`${((performance.now() - t0) / 1000).toFixed(1)}초 ${msg}`);
      report($('heard').textContent);
    },
  });
  test.start();
};
$('testStop').onclick = () => { test?.stop(); $('testState').textContent = '정지'; };
$('testDlg').addEventListener('close', () => { test?.stop(); test = null; });
$('copyReport').onclick = async () => {
  try { await navigator.clipboard.writeText($('report').textContent); $('testState').textContent = '결과를 복사했습니다'; }
  catch { $('testState').textContent = '복사할 수 없습니다. 아래 글을 직접 선택해 주세요.'; }
};

// ── 말하기 속도 ──
let speedStart = null;
$('speedBtn').onclick = () => { speedStart = null; $('speedGo').textContent = '시작'; $('speedOut').textContent = `현재 분당 ${settings.cpm}자`; $('speedDlg').showModal(); };
$('speedGo').onclick = () => {
  if (speedStart === null) { speedStart = performance.now(); $('speedGo').textContent = '끝'; $('speedOut').textContent = '읽는 중…'; return; }
  const sec = (performance.now() - speedStart) / 1000;
  speedStart = null;
  $('speedGo').textContent = '다시 측정';
  const cpm = Math.round((countChars($('speedText').textContent) / sec) * 60);
  if (cpm < 80 || cpm > 700) { $('speedOut').textContent = '측정 시간이 이상합니다. 다시 해 주세요.'; return; }
  settings.cpm = cpm;
  saveSettings();
  refreshMeta();
  $('speedOut').textContent = `분당 ${cpm}자로 저장했습니다`;
};
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

initDict();
initNet();

// ── 시작 ──
(async () => {
  renderFonts();
  try {
    for (const f of await db.all('fonts')) await loadFont(f.name, f.data).catch(() => {});
    renderFonts();
    scripts = await db.all('scripts');
    if (scripts.length) { ensureOrder(); sortScripts(); await select(scripts[0]); }
    else await create('연습 원고', SAMPLE);
  } catch (e) {
    $('saved').textContent = `저장소를 열 수 없습니다: ${e?.message || e}. 개인정보 보호 모드를 끄고 다시 여세요.`;
  }
})();
