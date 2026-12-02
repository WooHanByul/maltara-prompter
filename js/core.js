// 화면과 무관한 계산: 시간, 원고 위치, 음성 일치

// 읽는 글자 수(공백 제외)
export const countChars = (s) => s.replace(/\s/g, '').length;

export function formatTime(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// "3:20", "03:20", "200"(초) → 초. 잘못된 값은 null
export function parseTime(text) {
  const m = String(text).trim().match(/^(?:(\d+):)?(?:(\d+):)?(\d+)$/);
  if (!m) return null;
  return m.slice(1).filter((v) => v !== undefined).reduce((a, v) => a * 60 + Number(v), 0);
}

// [촬영 지시]를 나눈다. state.inDir 는 서식 경계를 넘어 이어진다.
export function splitDirections(text, state) {
  const out = [];
  let buf = '';
  const push = (dir) => { if (buf) out.push({ text: buf, dir }); buf = ''; };
  for (const ch of text) {
    if (ch === '[' && !state.inDir) { push(false); state.inDir = true; buf += ch; }
    else if (ch === ']' && state.inDir) { buf += ch; push(true); state.inDir = false; }
    else buf += ch;
  }
  push(state.inDir);
  return out;
}

// 비교용: 한글은 자모로 풀고 글자·숫자만 남긴다
export const normalize = (s) => s.normalize('NFD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// words: [{text, c}] (c = 단어 시작까지의 읽는 글자 수)
export function buildIndex(words) {
  let norm = '';
  const ends = []; // norm 위치 → 읽는 글자 위치
  for (const w of words) {
    const n = normalize(w.text);
    const len = countChars(w.text);
    for (let i = 0; i < n.length; i++) ends.push(w.c + ((i + 1) / n.length) * len);
    norm += n;
  }
  return { norm, ends };
}

// pattern 이 text 의 어느 부분과 가장 비슷한지(끝 위치별 편집 거리)
function distances(pattern, text) {
  let prev = Array.from({ length: pattern.length + 1 }, (_, i) => i);
  const out = [];
  for (let j = 0; j < text.length; j++) {
    const cur = [0];
    for (let i = 1; i <= pattern.length; i++) {
      cur[i] = Math.min(prev[i - 1] + (pattern[i - 1] === text[j] ? 0 : 1), prev[i] + 1, cur[i - 1] + 1);
    }
    out.push(cur[pattern.length]);
    prev = cur;
  }
  return out;
}

// 들은 말의 끝부분을 현재 위치 주변에서 찾아 새 위치(읽는 글자 수)를 돌려준다. 없으면 null
export function matchPosition(index, heard, pos) {
  const tail = normalize(heard).slice(-24);
  if (tail.length < 7) return null;
  let at = index.ends.findIndex((e) => e > pos);
  if (at < 0) at = index.ends.length;
  const from = Math.max(0, at - 60);
  const to = Math.min(index.norm.length, at + 260);
  const d = distances(tail, index.norm.slice(from, to));
  let best = null;
  for (let j = 0; j < d.length; j++) {
    const ratio = d[j] / tail.length;
    if (ratio > 0.34) continue;
    const jump = from + j + 1 - at;
    // 멀리 건너뛰거나 뒤로 가려면 더 정확해야 한다
    if ((jump > 90 || jump < -20) && ratio > 0.18) continue;
    const score = ratio + Math.abs(jump) / 1500 + (jump < -3 ? 0.05 : 0);
    if (!best || score < best.score) best = { score, end: from + j };
  }
  return best ? index.ends[best.end] : null;
}

// 위치를 놓쳤을 때(손으로 옮긴 뒤, 한동안 일치가 없을 때) 앞뒤로 넓게 다시 찾는다.
// 넓게 찾는 만큼 더 긴 말이 더 정확히 맞아야 한다.
export function relockPosition(index, heard, pos) {
  const tail = normalize(heard).slice(-24);
  if (tail.length < 12) return null;
  let at = index.ends.findIndex((e) => e > pos);
  if (at < 0) at = index.ends.length;
  const from = Math.max(0, at - 600);
  const d = distances(tail, index.norm.slice(from, at + 600));
  let best = null;
  for (let j = 0; j < d.length; j++) {
    const ratio = d[j] / tail.length;
    if (ratio > 0.22) continue;
    const score = ratio + Math.abs(from + j + 1 - at) / 4000; // 같은 말이면 가까운 곳
    if (!best || score < best.score) best = { score, end: from + j };
  }
  return best ? index.ends[best.end] : null;
}

// 읽어야 할 문장이 얼마나 인식됐는지 0~100
export function similarity(expected, heard) {
  const a = normalize(expected);
  const b = normalize(heard);
  if (!a) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), prev[j] + 1, cur[j - 1] + 1);
    }
    prev = cur;
  }
  return Math.max(0, Math.round((1 - prev[b.length] / a.length) * 100));
}

// 줄 위치표 [{c, y}] 에서 선형 보간
export function interpolate(points, value, from, to) {
  if (!points.length) return 0;
  if (value <= points[0][from]) return points[0][to];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (value <= b[from]) {
      const span = b[from] - a[from];
      return span ? a[to] + ((value - a[from]) / span) * (b[to] - a[to]) : b[to];
    }
  }
  return points[points.length - 1][to];
}

// 속도가 끊기지 않게 목표를 따라간다 (임계 감쇠 스프링). time 이 클수록 부드럽다.
export function smoothDamp(value, target, velocity, time, dt) {
  const omega = 2 / time;
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = value - target;
  const temp = (velocity + omega * change) * dt;
  return { value: target + (change + temp) * decay, velocity: (velocity - omega * temp) * decay };
}

// 00:00:00 (시:분:초)
export function formatTimecode(sec) {
  const s = Math.max(0, Math.round(sec));
  const two = (n) => String(n).padStart(2, '0');
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

// 최근 읽은 속도(분당 글자). trail: [{t(ms), pos}]. 충분히 읽지 않았으면 fallback
export function paceFrom(trail, fallback) {
  if (trail.length < 2) return fallback;
  const a = trail[0], b = trail[trail.length - 1];
  const sec = (b.t - a.t) / 1000;
  const chars = b.pos - a.pos;
  if (sec < 6 || chars < 8) return fallback;
  return Math.max(80, Math.min(700, (chars / sec) * 60));
}

// 끝까지 읽었을 때의 타임코드: 지금까지 흐른 시간 + 남은 글자 / 속도
export const projectTotal = (elapsedSec, remainingChars, cpm) => elapsedSec + (Math.max(0, remainingChars) / cpm) * 60;
