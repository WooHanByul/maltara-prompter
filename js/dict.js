// 내 단어 사전: 음성 인식이 자꾸 틀리게 듣는 말을 등록해 두면 촬영 후 확인 창에서 바른 말로 바꿔 보여 준다
import { syllables, cost } from './adlib.js?v=25';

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

// 글자(음절) 단위 편집거리. 소리가 비슷한 글자(자모 하나만 다름)는 싸게 친다
function distance(a, b) {
  const A = syllables(a), B = syllables(b);
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    for (let j = 1; j <= B.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + Math.min(1, cost(A[i - 1], B[j - 1])));
    prev = cur;
  }
  return prev[B.length];
}

// 바른 말만 등록한 말: 인식이 소리 비슷하게 틀렸으면(한두 글자, 띄어쓰기 다름) 그 말로 바꾼다
function snap(text, words) {
  const vocab = [...new Set(words)].filter((w) => compact(w).length >= 2).sort((a, b) => compact(b).length - compact(a).length);
  if (!vocab.length) return text;
  const tokens = text.split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < tokens.length;) {
    let best = null;
    for (const w of vocab) {
      const wc = compact(w), allowed = wc.length >= 3 ? Math.max(1, 0.3 * wc.length) : 0.7;
      for (let k = 1; k <= 4 && i + k <= tokens.length; k++) {
        const c = compact(tokens.slice(i, i + k).join(''));
        if (Math.abs(c.length - wc.length) > 2) continue;
        const d = distance(c, wc);
        if (d > allowed) continue;
        const score = d / wc.length;
        if (!best || score < best.score || (score === best.score && k > best.k)) best = { w, k, score };
      }
    }
    if (best) { out.push(best.w); i += best.k; } else out.push(tokens[i++]);
  }
  return out.join(' ');
}

// 한 번에 훑으며 가장 긴 항목부터 바꾼다 (바꾼 결과에 다른 항목이 또 적용되지 않는다). 그다음 바른 말만 등록한 말로 소리 비슷한 것을 고친다
export function applyDict(text, list = loadDict()) {
  const pairs = list.filter((e) => compact(e.from).length >= 2).sort((a, b) => compact(b.from).length - compact(a.from).length);
  let out = text;
  if (pairs.length) {
    const all = new RegExp(pairs.map((e) => `(${pattern(e.from)})`).join('|'), 'g');
    out = out.replace(all, (...m) => pairs[m.slice(1, pairs.length + 1).findIndex((g) => g !== undefined)].to);
  }
  return snap(out, list.filter((e) => !compact(e.from)).map((e) => e.to.trim()));
}

export function addEntry(from, to) {
  const f = from.trim().replace(/\s+/g, ' '), t = to.trim().replace(/\s+/g, ' ');
  if (compact(t).length < 2) return { ok: false, message: '바른 말을 두 글자 이상 적어 주세요.' };
  if (f && compact(f).length < 2) return { ok: false, message: '틀리게 들리는 말은 비워 두거나 두 글자 이상 적어 주세요.' };
  if (f && f === t) return { ok: false, message: '두 칸이 같습니다. 바른 말로 고쳐 주세요.' }; // 띄어쓰기만 다른 것은 허용
  const list = loadDict();
  const at = list.findIndex((e) => (f ? compact(e.from) === compact(f) : !compact(e.from) && compact(e.to) === compact(t)));
  if (at >= 0) list[at] = { from: f, to: t }; else list.push({ from: f, to: t });
  const done = f ? '사전에 추가했습니다. 다음에 애드립을 확인할 때부터 적용됩니다.' : '바른 말을 등록했습니다. 비슷하게 틀리게 들린 말을 이 말로 바꿔 줍니다. 다음에 애드립을 확인할 때부터 적용됩니다.';
  return saveDict(list) ? { ok: true, message: at >= 0 ? '이미 있던 항목입니다.' : done } : { ok: false, message: '저장하지 못했습니다.' };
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
      text.textContent = compact(e.from) ? `${e.from} → ${e.to}` : `📌 ${e.to}  (비슷하게 틀리게 들리면 이 말로)`;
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
