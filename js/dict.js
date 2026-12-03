// 내 단어 사전: 음성 인식이 자꾸 틀리게 듣는 말을 등록해 두면 촬영 후 확인 창에서 바른 말로 바꿔 보여 준다
const KEY = 'maltara-dict';

export function loadDict() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(v) ? v.filter((e) => e && typeof e.from === 'string' && typeof e.to === 'string') : [];
  } catch { return []; }
}
const saveDict = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } };

const compact = (s) => s.replace(/\s+/g, '');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 띄어쓰기는 인식마다 달라서, 글자 사이의 공백은 있어도 없어도 같은 말로 본다
const pattern = (from) => [...compact(from)].map(esc).join('\\s*');

// 한 번에 훑으며 가장 긴 항목부터 바꾼다 (바꾼 결과에 다른 항목이 또 적용되지 않는다)
export function applyDict(text, list = loadDict()) {
  const items = [...list].filter((e) => compact(e.from).length >= 2).sort((a, b) => compact(b.from).length - compact(a.from).length);
  if (!items.length) return text;
  const all = new RegExp(items.map((e) => `(${pattern(e.from)})`).join('|'), 'g');
  return text.replace(all, (...m) => items[m.slice(1, items.length + 1).findIndex((g) => g !== undefined)].to);
}

export function addEntry(from, to) {
  const f = from.trim().replace(/\s+/g, ' '), t = to.trim().replace(/\s+/g, ' ');
  if (compact(f).length < 2) return { ok: false, message: '틀리게 들리는 말을 두 글자 이상 적어 주세요.' };
  if (!t) return { ok: false, message: '바른 말을 적어 주세요.' };
  if (f === t) return { ok: false, message: '두 칸이 같습니다. 바른 말로 고쳐 주세요.' }; // 띄어쓰기만 다른 것은 허용
  const list = loadDict();
  const at = list.findIndex((e) => compact(e.from) === compact(f));
  if (at >= 0) list[at] = { from: f, to: t }; else list.push({ from: f, to: t });
  return saveDict(list) ? { ok: true, message: at >= 0 ? '이미 있던 항목을 바꿨습니다.' : '사전에 추가했습니다. 다음에 애드립을 확인할 때부터 적용됩니다.' } : { ok: false, message: '저장하지 못했습니다.' };
}

export function removeEntry(index) {
  const list = loadDict();
  list.splice(index, 1);
  saveDict(list);
}

// 사전 창
export function initDict() {
  const $ = (id) => document.getElementById(id);
  const draw = () => {
    const list = loadDict();
    const items = list.map((e, i) => {
      const li = document.createElement('li');
      const text = document.createElement('div');
      text.textContent = `${e.from} → ${e.to}`;
      const del = Object.assign(document.createElement('button'), { textContent: '삭제', className: 'danger' });
      del.onclick = () => { removeEntry(i); draw(); };
      li.append(text, del);
      return li;
    });
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'dim';
      li.textContent = '아직 등록한 말이 없습니다.';
      items.push(li);
    }
    $('dictList').replaceChildren(...items);
  };
  $('dictBtn').onclick = () => { draw(); $('dictStatus').textContent = ''; $('dictDlg').showModal(); };
  $('dictAdd').onclick = () => {
    const r = addEntry($('dictFrom').value, $('dictTo').value);
    $('dictStatus').textContent = r.message;
    if (r.ok) { $('dictFrom').value = ''; $('dictTo').value = ''; draw(); }
  };
}
