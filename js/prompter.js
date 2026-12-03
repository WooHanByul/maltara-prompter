// 촬영 화면. 위치(pos)는 "읽은 글자 수"로 관리하므로 글자 크기를 바꿔도 유지된다.
import { splitDirections, countChars, buildIndex, matchPosition, relockPosition, interpolate, smoothDamp, formatTime, parseTime, formatTimecode, paceFrom, projectTotal } from './core.js?v=15';
import { settings, saveSettings } from './settings.js?v=15';
import { analyze } from './adlib.js?v=15';
import { spokenText } from './doc.js?v=15';
import { createRecognizer } from './voice.js?v=15';

const $ = (id) => document.getElementById(id);
const root = $('prompter'), stage = $('stage'), content = $('content');

let words = [], marks = [], sentences = [0], points = [], index = null;
let total = 0, pos = 0, shownY = null;
let velocity = 0, matchedAt = 0, stageHeight = 0;
let playing = false, partEnd = null, lastHeard = 0, ignoreBefore = 0;
let voiceAt = 0, stale = false; // 마지막으로 인식 결과가 온 시각, 오래 소식이 없는지
const STALE = 6000;
// 촬영 중 들은 말을 구간별로 모은다. 손으로 옮길 때마다 구간을 나눠, 어디서 읽기 시작했는지 안다.
let take = [], segStart = 0, segBase = 0, heardTotal = '';
function flushSegment() {
  const text = heardTotal.slice(segBase).trim();
  if (text) take.push({ startPos: Math.round(segStart), text });
  segBase = heardTotal.length;
}
export const getTake = () => take.map((s) => ({ ...s }));
// 애드립을 촬영 중 화면에 바로 보여 준다 (원고 파일은 촬영 후 확인해서 고친다)
let scriptSpoken = '', liveLines = new Map(), liveTimer = 0;
function showLive(item) {
  let line = liveLines.get(item.after);
  if (line) {
    if (item.text.length < line.textContent.length) return; // 말이 줄어드는 인식 수정은 따르지 않는다
  } else {
    let before = null;
    if (item.after > 0) {
      const w = words.find((x) => x.c + countChars(x.text) === item.after);
      before = w?.el;
      while (before && before.parentElement !== content) before = before.parentElement;
      if (!before) return;
    }
    line = document.createElement('div');
    line.className = 'live';
    line.append(document.createElement('span'));
    if (before) before.after(line); else content.prepend(line);
    liveLines.set(item.after, line);
  }
  if (line.textContent !== item.text) { line.firstChild.textContent = item.text; measure(); }
}
function runLive() {
  liveTimer = 0;
  if (!settings.liveAdlib || !recognizer || !playing) return;
  const heard = heardTotal.slice(segBase).trim().split(/\s+/).slice(-41, -1); // 끝 단어는 아직 말하는 중일 수 있어 뺀다
  if (heard.length < 2) return;
  // 최근 말만 현재 위치 근처의 원고와 견준다
  const found = analyze(scriptSpoken, [{ startPos: Math.max(0, pos - 320), text: heard.join(' ') }]);
  for (const item of found.inserts) if (!item.retake) showLive(item);
}
function scheduleLive() { if (settings.liveAdlib && !liveTimer) liveTimer = setTimeout(runLive, 700); }
// 타임코드: 첫 시작부터 흐르고(영상 촬영이 계속되므로 일시정지 중에도 흐름), 예상 종료는 읽는 속도로 계산
let tcStart = null, trail = [], speedNow = 0, lastTc = 0;
function updateTimecode(now) {
  if (now - lastTc < 250) return;
  lastTc = now;
  const elapsed = tcStart === null ? 0 : (now - tcStart) / 1000;
  const measured = settings.mode === 'manual' ? settings.cpm : paceFrom(trail, settings.cpm);
  speedNow = settings.mode === 'manual' || !speedNow ? measured : speedNow * 0.8 + measured * 0.2;
  setText('tcNow', formatTimecode(elapsed));
  setText('tcEnd', formatTimecode(projectTotal(elapsed, (partEnd ?? total) - pos, speedNow)));
  setText('tcSpeed', `분당 ${Math.round(speedNow)}자`);
}
let moved = false; // 손으로 옮긴 뒤 아직 말을 다시 못 찾음
let raf = 0, lastFrame = 0, countTimer = 0, recognizer = null, wakeLock = null, onClose = null;
let findFrom = -1;

// 원고의 단어마다 span 을 씌우고 위치를 기록한다
function build(doc) {
  words = []; marks = []; sentences = [0]; total = 0;
  const state = { inDir: false };
  let sentenceEnded = false;
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.classList.contains('mk')) { marks.push({ name: n.textContent || '이름 없음', c: total }); sentenceEnded = true; }
        else {
          walk(n);
          if (/^(DIV|P|BR)$/.test(n.tagName)) sentenceEnded = true;
        }
        continue;
      }
      if (n.nodeType !== Node.TEXT_NODE) continue;
      const frag = document.createDocumentFragment();
      for (const seg of splitDirections(n.textContent, state)) {
        if (seg.dir) {
          const s = document.createElement('span');
          s.className = 'dir';
          s.textContent = seg.text;
          frag.append(s);
          continue;
        }
        for (const piece of seg.text.split(/(\s+)/)) {
          if (!piece) continue;
          if (!piece.trim()) { frag.append(piece); continue; }
          const span = document.createElement('span');
          span.className = 'w';
          span.textContent = piece;
          if (sentenceEnded && total > sentences.at(-1)) sentences.push(total);
          sentenceEnded = /[.?!。…]["'”’)]*$/.test(piece);
          words.push({ text: piece, c: total, el: span });
          total += countChars(piece);
          frag.append(span);
        }
      }
      n.replaceWith(frag);
    }
  };
  walk(doc);
  content.replaceChildren(...doc.childNodes);
  index = buildIndex(words);
}

// 줄마다 (글자 위치, 세로 위치) 표를 만든다
function measure() {
  points = [];
  let lastY = -Infinity;
  for (const w of words) {
    const y = w.el.offsetTop + w.el.offsetHeight / 2;
    if (y > lastY + w.el.offsetHeight / 2) { points.push({ c: w.c, y }); lastY = y; }
  }
  if (words.length) points.push({ c: total, y: lastY + words.at(-1).el.offsetHeight });
}

function layout() {
  content.style.fontSize = `${settings.size}px`;
  content.style.lineHeight = settings.line;
  content.style.padding = `0 ${settings.margin}%`;
  stage.style.transform = `scale(${settings.mirrorX ? -1 : 1}, ${settings.mirrorY ? -1 : 1})`;
  $('guide').style.top = `${settings.guide}%`;
  $('guide').hidden = !settings.showGuide;
  $('timecode').hidden = !settings.showTimecode;
  $('timecode').style.fontSize = `${settings.tcSize}px`;
  $('timecode').style.transform = `scale(${settings.mirrorX ? -1 : 1}, ${settings.mirrorY ? -1 : 1})`; // 반사해서 볼 때도 읽히게
  measure();
  stageHeight = stage.clientHeight;
  shownY = null;
}

// 값이 바뀔 때만 써서 매 화면마다 다시 배치하지 않게 한다
function setText(id, text) { if ($(id).textContent !== text) $(id).textContent = text; }

// 음성 인식은 띄엄띄엄 도착하므로, 마지막 인식 뒤 잠깐은 읽는 속도만큼 앞을 겨냥한다
function aim() {
  if (!playing || !matchedAt) return pos;
  const since = Math.min(0.6, (performance.now() - matchedAt) / 1000);
  return Math.min(pos + since * (settings.cpm / 60), partEnd ?? total);
}

function render(dt = 0) {
  let target = interpolate(points, aim(), 'c', 'y');
  if (shownY === null) { shownY = target; velocity = 0; }
  else {
    // 조금 앞서 있을 때는 뒤로 흔들리지 않고 기다린다
    if (playing && target < shownY && shownY - target < settings.size * settings.line * 1.5) target = shownY;
    ({ value: shownY, velocity } = smoothDamp(shownY, target, velocity, settings.smooth, dt));
  }
  content.style.transform = `translate3d(0, ${(stageHeight * settings.guide) / 100 - shownY}px, 0)`;
  const sec = (c) => (c / settings.cpm) * 60;
  setText('time', `${formatTime(sec(pos))} / ${formatTime(sec(total))} · 남은 ${formatTime(sec(total - pos))}`);
  setText('cpm', `분당 ${settings.cpm}자`);
}

function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (playing) {
    // 혼합: 3초 넘게 따라가지 못하면 설정 속도로 넘긴다
    if (settings.mode === 'manual' || (settings.mode === 'hybrid' && now - lastHeard > 3000)) { pos += (settings.cpm / 60) * dt; matchedAt = 0; }
    const end = partEnd ?? total;
    if (pos >= end - 0.5) { pos = end; pause(); $('status').textContent = partEnd === null ? '끝까지 읽었습니다' : '이 부분이 끝났습니다'; }
  }
  if (playing && now - (trail.at(-1)?.t ?? 0) >= 400) {
    trail.push({ t: now, pos });
    while (trail.length && now - trail[0].t > 25000) trail.shift();
  }
  updateTimecode(now);
  if (playing && recognizer && !stale && now - voiceAt > STALE) {
    stale = true;
    $('status').textContent = '🎙 대기 중 · 말해도 안 따라오면 화면을 한 번 누르세요 (카운트다운 후 다시 시작)';
  }
  render(dt);
  raf = requestAnimationFrame(frame);
}

function currentMark() {
  let k = -1;
  marks.forEach((m, i) => { if (m.c <= pos + 0.5) k = i; });
  return k;
}
function updatePart() {
  const next = marks.find((m) => m.c > pos + 0.5);
  partEnd = $('onlyPart').checked ? (next ? next.c : total) : null;
}

function startVoice() {
  stopVoice();
  if (settings.mode === 'manual') { $('status').textContent = ''; return; }
  recognizer = createRecognizer({
    onText: (recent, whole) => {
      heardTotal = whole;
      scheduleLive();
      voiceAt = performance.now();
      stale = false;
      if (!playing || performance.now() < ignoreBefore) return;
      let next = matchPosition(index, recent, pos);
      if (next === null && (moved || performance.now() - lastHeard > 2500)) {
        next = relockPosition(index, recent, pos);
        if (next === null) { $('status').textContent = '🎙 위치 찾는 중 · 기준선 근처를 이어서 읽어 주세요'; return; }
      }
      if (next === null) return;
      moved = false;
      $('status').textContent = '🎙 듣는 중';
      const to = Math.min(next, partEnd ?? total);
      if (Math.abs(to - pos) > 0.1) matchedAt = performance.now();
      pos = to;
      lastHeard = performance.now();
    },
    onState: (msg) => { $('status').textContent = `🎙 ${msg}`; },
  });
  voiceAt = performance.now();
  stale = false;
  heardTotal = '';
  segBase = 0;
  segStart = pos;
  recognizer.start();
}
function stopVoice() {
  if (recognizer) flushSegment();
  recognizer?.stop();
  recognizer = null;
  heardTotal = '';
  segBase = 0;
}

function setButton() {
  $('pPlay').textContent = playing || countTimer ? '⏸ 일시정지' : '▶ 시작';
  root.classList.toggle('playing', playing);
}

function play(minCount = 0) {
  if (playing || countTimer) return;
  if (pos >= total - 0.5) pos = 0;
  updatePart();
  $('settings').hidden = true;
  let n = Math.max(minCount, settings.countdown);
  const go = () => {
    countTimer = 0;
    $('count').hidden = true;
    playing = true;
    tcStart ??= performance.now();
    moved = false;
    lastHeard = performance.now();
    setButton();
    startVoice();
  };
  if (!n) return go();
  const tick = () => {
    if (n <= 0) return go();
    $('count').hidden = false;
    $('count').textContent = n--;
    countTimer = setTimeout(tick, 1000);
  };
  tick();
  setButton();
}
function pause() {
  clearTimeout(countTimer);
  countTimer = 0;
  $('count').hidden = true;
  playing = false;
  matchedAt = 0;
  trail = [];
  stopVoice();
  $('status').textContent = '';
  setButton();
}
const toggle = () => (playing || countTimer ? pause() : play());
// 인식이 멈춘 듯할 때: 아이패드에서 작동이 확인된 "멈춤 → 시작"을 한 번에 한다
function reconnect() { pause(); play(1); }

// 손으로 옮기면 그 위치부터 다시 따라간다
function seek(c) {
  flushSegment();
  pos = Math.max(0, Math.min(total, c));
  updatePart();
  lastHeard = performance.now();
  matchedAt = 0;
  shownY = null;
  segStart = pos;
  ignoreBefore = performance.now() + 300;
  moved = true;
  // 마이크를 다시 켜면 아이패드에서 인식이 멈출 수 있어, 켠 채로 이전 말만 버린다
  recognizer?.skip();
}
const prevSentence = () => seek([...sentences].reverse().find((c) => c < pos - 8) ?? 0);
const nextSentence = () => seek(sentences.find((c) => c > pos + 0.5) ?? total);

function speed(step) {
  settings.cpm = Math.max(80, Math.min(700, settings.cpm + step));
  saveSettings();
}

function findWord() {
  const q = $('pFind').value.trim().toLowerCase();
  if (!q || !words.length) return;
  // 여러 단어도 찾도록 단어를 이어 붙인 글에서 검색
  let text = '';
  const starts = words.map((w) => { const s = text.length; text += `${w.text.toLowerCase()} `; return s; });
  let i = text.indexOf(q, findFrom + 1);
  if (i < 0) i = text.indexOf(q);
  words.forEach((w) => w.el.classList.remove('hit'));
  if (i < 0) { $('status').textContent = '찾는 단어가 없습니다'; return; }
  findFrom = i;
  let k = starts.findLastIndex((s) => s <= i);
  pause();
  seek(words[k].c);
  for (; k < words.length && starts[k] < i + q.length; k++) words[k].el.classList.add('hit');
}

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
}

export function openPrompter(doc, startAt, closed) {
  onClose = closed;
  root.hidden = false;
  $('home').inert = true;
  scriptSpoken = spokenText(doc);
  liveLines = new Map();
  clearTimeout(liveTimer);
  liveTimer = 0;
  build(doc);
  $('pMarkers').replaceChildren(new Option('부분으로 이동…', ''), ...marks.map((m, i) => new Option(m.name, String(i))));
  $('pMode').value = settings.mode;
  $('onlyPart').checked = false;
  $('settings').hidden = true;
  $('status').textContent = '';
  findFrom = -1;
  playing = false;
  partEnd = null;
  pos = Math.min(startAt, total);
  take = [];
  tcStart = null;
  trail = [];
  speedNow = 0;
  lastTc = 0;
  heardTotal = '';
  segBase = 0;
  segStart = pos;
  layout();
  document.fonts.ready.then(() => { if (!root.hidden) layout(); });
  setButton();
  lastFrame = performance.now();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
  keepAwake();
}

function close() {
  clearTimeout(liveTimer);
  liveTimer = 0;
  pause();
  cancelAnimationFrame(raf);
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  root.hidden = true;
  $('home').inert = false;
  if (document.fullscreenElement) document.exitFullscreen();
  onClose?.();
}

// ── 조작 ──
$('pClose').onclick = close;
$('tcReset').onclick = () => { tcStart = playing ? performance.now() : null; lastTc = 0; };
export const pausePrompter = () => { if (!root.hidden) pause(); };
export const closePrompter = () => { if (!root.hidden) close(); };
$('pPlay').onclick = toggle;
$('pPrev').onclick = prevSentence;
$('pNext').onclick = nextSentence;
$('slower').onclick = () => speed(-10);
$('faster').onclick = () => speed(10);
$('pMode').onchange = (e) => {
  settings.mode = e.target.value;
  saveSettings();
  lastHeard = performance.now();
  if (playing) startVoice();
};
$('pMarkers').onchange = (e) => {
  if (e.target.value !== '') seek(marks[Number(e.target.value)].c);
  e.target.value = '';
  e.target.blur();
};
$('onlyPart').onchange = () => { $('onlyPart').blur(); updatePart();if ($('onlyPart').checked) $('status').textContent = `이 부분만: ${marks[currentMark()]?.name ?? '처음'}`; };
const jump = () => {
  const sec = parseTime($('jump').value);
  if (sec === null) { $('status').textContent = '시간을 03:20 처럼 입력하세요'; return; }
  pause();
  seek((sec * settings.cpm) / 60);
  $('jump').blur();
};
$('jumpBtn').onclick = jump;
$('jump').onkeydown = (e) => { if (e.key === 'Enter') jump(); };
$('pFindBtn').onclick = findWord;
$('pFind').oninput = () => { findFrom = -1; };
$('pFind').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) findWord(); };
$('setBtn').onclick = () => { $('settings').hidden = !$('settings').hidden; };
for (const input of document.querySelectorAll('[data-set]')) {
  const key = input.dataset.set;
  const check = input.type === 'checkbox';
  if (check) input.checked = settings[key]; else input.value = settings[key];
  input.oninput = () => {
    settings[key] = check ? input.checked : Number(input.value);
    saveSettings();
    layout();
  };
  input.onchange = () => input.blur(); // 페달·키보드 조작이 계속 되도록
}

// 화면 밀기와 누르기
let drag = null;
stage.addEventListener('pointerdown', (e) => {
  drag = { y: e.clientY, from: interpolate(points, pos, 'c', 'y'), moved: false };
  stage.setPointerCapture(e.pointerId);
});
stage.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = (e.clientY - drag.y) * (settings.mirrorY ? -1 : 1);
  if (!drag.moved && Math.abs(dy) < 8) return;
  drag.moved = true;
  pos = Math.max(0, Math.min(total, interpolate(points, drag.from - dy, 'y', 'c')));
  shownY = null;
  ignoreBefore = Infinity;
});
stage.addEventListener('pointerup', () => {
  if (drag?.moved) seek(pos);
  else if (drag && playing && recognizer && performance.now() - voiceAt > STALE) {
    // 인식 소식이 없을 때 한 번 누르면 일시정지 대신 다시 시작
    reconnect();
  } else if (drag) {
    toggle();
    if (!playing && !countTimer) $('status').textContent = '일시정지 · 화면을 누르면 이어집니다';
  }
  drag = null;
});
stage.addEventListener('pointercancel', () => { if (drag?.moved) seek(pos); drag = null; });
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  seek(interpolate(points, interpolate(points, pos, 'c', 'y') + e.deltaY * (settings.mirrorY ? -1 : 1), 'y', 'c'));
}, { passive: false });

// 키보드·블루투스 페달
document.addEventListener('keydown', (e) => {
  if (root.hidden || e.metaKey || e.ctrlKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.closest?.('dialog')) return;
  const actions = {
    ' ': toggle, Enter: toggle, PageDown: toggle, PageUp: prevSentence,
    ArrowLeft: prevSentence, ArrowRight: nextSentence,
    ArrowUp: () => speed(10), ArrowDown: () => speed(-10), Escape: close,
  };
  const act = actions[e.key];
  if (!act) return;
  e.preventDefault();
  document.activeElement?.blur();
  act();
});

addEventListener('resize', () => { if (!root.hidden) layout(); });
document.addEventListener('visibilitychange', () => {
  if (root.hidden) return;
  if (document.hidden) pause(); else keepAwake();
});
