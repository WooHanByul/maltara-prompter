// 원고 HTML 다루기: 안전한 태그만 남기기, 말하는 글 추출
import { splitDirections } from './core.js?v=6';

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
      for (const p of ['color', 'fontFamily', 'fontWeight', 'fontStyle']) {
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
