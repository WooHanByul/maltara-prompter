// 원고 HTML 다루기: 안전한 태그만 남기기, 말하는 글 추출
import { splitDirections, countChars } from './core.js?v=15';

const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'SPAN', 'FONT', 'DIV', 'P', 'BR', 'H2']);
const BLOCK = new Set(['DIV', 'P', 'H2']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'TEMPLATE']);

export function sanitize(html) {
  // 별도 문서에서 해석하므로 스크립트나 이미지가 실행·요청되지 않는다
  const source = new DOMParser().parseFromString(html || '', 'text/html').body;
  const clean = (from, to) => {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) { to.append(node.textContent); continue; }
      if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.tagName)) continue;
      if (!ALLOWED.has(node.tagName)) { clean(node, to); continue; }
      const el = document.createElement(node.tagName === 'FONT' ? 'span' : node.tagName);
      if (node.tagName === 'H2') el.className = 'mk';
      for (const p of ['color', 'backgroundColor', 'fontFamily', 'fontWeight', 'fontStyle']) {
        if (node.style[p]) el.style[p] = node.style[p];
      }
      if (node.tagName === 'FONT') {
        if (node.getAttribute('color')) el.style.color = node.getAttribute('color');
        if (node.getAttribute('face')) el.style.fontFamily = node.getAttribute('face');
      }
      clean(node, el);
      to.append(el);
    }
  };
  const out = document.createElement('div');
  clean(source, out);
  return out.innerHTML;
}

export const toElement = (html) => {
  const el = document.createElement('div');
  el.innerHTML = sanitize(html);
  return el;
};

// 마커와 [지시]를 뺀 말하는 글
export function spokenText(root) {
  let out = '';
  const state = { inDir: false };
  const newline = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) {
        out += splitDirections(n.textContent, state).filter((s) => !s.dir).map((s) => s.text).join('');
      } else if (n.tagName === 'BR') out += '\n';
      else if (n.classList?.contains('mk')) newline();
      else {
        if (BLOCK.has(n.tagName)) newline();
        walk(n);
        if (BLOCK.has(n.tagName)) newline();
      }
    }
  };
  walk(root);
  return out.replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function textToHtml(text) {
  const el = document.createElement('div');
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const div = document.createElement('div');
    if (line) div.textContent = line; else div.append(document.createElement('br'));
    el.append(div);
  }
  return el.innerHTML;
}

// 읽는 글자 위치 [from, to) 를 원고에서 뺀다 (공백·[지시]·마커 글자는 세지 않는다). skip 안의 글은 건드리지 않는다
function cutChars(root, cuts, skip) {
  if (!cuts.length) return;
  const state = { inDir: false };
  let c = 0;
  const texts = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest('.mk') || [...skip].some((el) => el.contains(n))) continue;
    texts.push(n);
  }
  const touched = new Set();
  for (const node of texts) {
    let out = '';
    let changed = false;
    for (const part of splitDirections(node.textContent, state)) {
      if (part.dir) { out += part.text; continue; }
      for (const ch of part.text) {
        if (/\s/.test(ch)) { out += ch; continue; }
        const gone = cuts.some((x) => c >= x.from && c < x.to);
        c++;
        if (gone) changed = true; else out += ch;
      }
    }
    if (changed) { node.textContent = out.replace(/ {2,}/g, ' '); touched.add(node.parentElement); }
  }
  for (const el of touched) {
    const block = el.closest('div, p');
    if (block && block !== root && !block.textContent.trim() && !block.querySelector('br')) block.remove();
    else if (el !== root && !el.textContent.trim() && el.tagName === 'SPAN') el.remove();
  }
}

// 읽는 글자 위치 after 에서 글을 둘로 나눠 그 사이에 mark 를 끼운다. 못 찾으면 false
function insertInline(root, after, mark, skip) {
  const state = { inDir: false };
  let c = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest('.mk') || [...skip].some((el) => el.contains(n))) continue;
    let off = 0;
    for (const part of splitDirections(n.textContent, state)) {
      if (part.dir) { off += part.text.length; continue; }
      for (const ch of part.text) {
        off += ch.length;
        if (/\s/.test(ch)) continue;
        if (++c !== after) continue;
        const rest = n.splitText(off);
        const gap = (t) => document.createTextNode(t);
        rest.before(gap(' '), mark);
        if (rest.textContent && !/^\s/.test(rest.textContent)) rest.before(gap(' '));
        return true;
      }
    }
  }
  return false;
}

// 읽는 글자 위치(after)에 말을 끼우고, 읽지 않은 부분(cuts)을 뺀다. items: [{after, text}], cuts: [{from, to}]
// 줄 중간이면 그 자리에 바로, 줄 끝이면 새 줄로 넣는다
export function insertAfterChars(html, items, cuts = []) {
  const root = toElement(html);
  const kids = [...root.childNodes];
  const ends = [];
  let sum = 0;
  for (const kid of kids) {
    const box = document.createElement('div');
    box.append(kid.cloneNode(true));
    sum += countChars(spokenText(box));
    ends.push(sum);
  }
  const at = (after) => {
    if (after <= 0) return -1;
    const k = ends.findIndex((e) => e >= after);
    return k < 0 ? kids.length - 1 : k;
  };
  const makeMark = (text) => {
    const mark = document.createElement('span');
    mark.style.backgroundColor = '#1e3a5f'; // 끼운 말은 글자색은 그대로, 글자 뒤만 어두운 파란색
    mark.textContent = text;
    return mark;
  };
  const last = new Map();
  const added = [];
  const sorted = [...items].sort((a, b) => a.after - b.after);
  const inline = [], blocks = [];
  for (const item of sorted) {
    const k = at(item.after);
    (k >= 0 && ends[k] > item.after ? inline : blocks).push(item);
  }
  for (const item of blocks) {
    const line = document.createElement('div');
    line.append(makeMark(item.text));
    const k = at(item.after);
    const prev = last.get(k);
    if (prev) prev.after(line);
    else if (!kids.length) root.append(line);
    else if (k < 0) root.prepend(line);
    else kids[k].after(line);
    last.set(k, line);
    added.push(line);
  }
  // 뒤쪽부터 끼워야 앞쪽 글자 위치가 밀리지 않는다 (끼운 글은 세지 않는다)
  for (const item of inline.reverse()) {
    const mark = makeMark(item.text);
    if (insertInline(root, item.after, mark, added)) added.push(mark);
    else { const line = document.createElement('div'); line.append(mark); root.append(line); added.push(line); }
  }
  cutChars(root, cuts, added);
  return root.innerHTML;
}

// 부분(마커) 번호로 구간을 정한다. section 이 null 이면 전체
function sectionRange(kids, section) {
  if (section === null) return [0, kids.length];
  const marks = kids.map((n, i) => (n.classList?.contains('mk') ? i : -1)).filter((i) => i >= 0);
  if (marks[section] === undefined) return [0, 0];
  return [marks[section] + 1, marks[section + 1] ?? kids.length];
}

// Claude 에게 보낼 글: 마커는 "## 이름", 굵게는 **…**, [촬영 지시]는 그대로
export function scriptToPlain(html, section = null) {
  const kids = [...toElement(html).childNodes];
  const [from, to] = sectionRange(kids, section);
  const inline = (node) => {
    let out = '';
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) out += n.textContent;
      else if (n.tagName === 'BR') out += '\n';
      else if (/^(B|STRONG)$/.test(n.tagName)) out += `**${inline(n)}**`;
      else out += inline(n);
    }
    return out;
  };
  return kids.slice(from, to).map((n) => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent;
    return n.classList?.contains('mk') ? `## ${n.textContent}` : inline(n);
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// 한 부분의 본문만 새 글로 바꾼다 (부분 이름은 그대로)
export function replaceSection(html, section, bodyHtml) {
  const root = toElement(html);
  const kids = [...root.childNodes];
  const [from, to] = sectionRange(kids, section);
  if (from === 0 && to === 0) return html;
  const add = toElement(bodyHtml);
  if (add.firstElementChild?.classList.contains('mk')) add.firstElementChild.remove();
  const after = kids[from - 1];
  kids.slice(from, to).forEach((n) => n.remove());
  after.after(...add.childNodes);
  return root.innerHTML;
}
