// 원고 목록과 편집 화면
import * as db from './db.js?v=10';
import { sanitize, toElement, spokenText, textToHtml } from './doc.js?v=10';
import { countChars, formatTime, similarity } from './core.js?v=10';
import { settings, saveSettings } from './settings.js?v=10';
import { openPrompter, getTake, pausePrompter, closePrompter } from './prompter.js?v=10';
import { initRetone } from './retone.js?v=10';
import { initAdlib } from './adlibui.js?v=10';
import { createRecognizer, voiceSupported, voiceLog } from './voice.js?v=10';
import { initAssistant } from './assistant.js?v=10';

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

function renderList() {
  scripts.sort((a, b) => b.updated - a.updated);
  $('list').replaceChildren(...scripts.map((s) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.className = s === current ? 'on' : '';
    b.append(s.title);
    const small = document.createElement('small');
    small.textContent = new Date(s.updated).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
    b.append(small);
    b.onclick = () => select(s);
    li.append(b);
    return li;
  }));
}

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
  const s = { id: newId(), title, html: sanitize(html), updated: Date.now() };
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
$('delBtn').onclick = async () => {
  if (!current || !confirm(`'${current.title}' 원고를 삭제할까요? 되돌릴 수 없습니다.`)) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  await db.remove('scripts', current.id);
  scripts = scripts.filter((s) => s !== current);
  current = null;
  if (scripts.length) await select(scripts[0]); else await create();
};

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

// ── 시작 ──
(async () => {
  renderFonts();
  try {
    for (const f of await db.all('fonts')) await loadFont(f.name, f.data).catch(() => {});
    renderFonts();
    scripts = await db.all('scripts');
    if (scripts.length) { scripts.sort((a, b) => b.updated - a.updated); await select(scripts[0]); }
    else await create('연습 원고', SAMPLE);
  } catch (e) {
    $('saved').textContent = `저장소를 열 수 없습니다: ${e?.message || e}. 개인정보 보호 모드를 끄고 다시 여세요.`;
  }
})();
