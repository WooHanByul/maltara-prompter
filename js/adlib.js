// 촬영 중 들은 말과 원고를 견주어, 원고에 없던 말(애드립)과 읽지 않은 부분을 찾는다.
// 화면과 무관한 계산이라 시험할 수 있다.
// 띄어쓰기를 다르게 듣거나(딜레이스피커/딜레이 스피커) 소리가 비슷한 글자로 잘못 듣는 일이 잦아서
// 단어가 아니라 글자(음절) 단위로 맞춘다.
import { countChars } from './core.js?v=10';

const INS = 1;          // 들은 글자가 원고에 없음
const DEL = 0.7;        // 원고의 글자를 읽지 않고 건너뜀. INS 보다 싸야 건너뜀이 애드립으로 잘못 잡히지 않는다
const SUB = 1.1;        // 전혀 다른 글자끼리 맞춤. 끼우고(1) 건너뛰는(0.7) 것보다 싸야 억지로 맞춰지지 않고, 단독으로는 INS 보다 비싸다
const NEAR = 0.35;      // 소리가 비슷한 글자(자모 하나만 다름)
const GOOD = 0.4;       // 이 이하면 제대로 읽은 글자로 본다
const MIN_RUN = 6;      // 이만큼 이상 이어서 원고에 없으면 애드립 후보(두 단어 안팎)
const LONG_RUN = 16;    // 이만큼 길면 건너뛴 글자와 겹쳐도 애드립으로 본다
const BRIDGE = 2;       // 애드립 사이에 우연히 맞은 글자가 이만큼 이하면 한 덩어리로 본다
const MIN_SKIP = 14;    // 이만큼 이상 이어서 안 읽으면 읽지 않은 부분

// ㅐ/ㅔ, ㅒ/ㅖ 는 소리가 같다
const VOWEL = { 0x1162: 0x1166, 0x1164: 0x1168 };

function syllables(text) {
  const out = [];
  for (const ch of text.normalize('NFC').toLowerCase()) {
    if (!/[\p{L}\p{N}]/u.test(ch)) continue;
    const d = ch.normalize('NFD');
    const b = d.length > 1 ? d.charCodeAt(1) : 0;
    out.push({ ch, a: d.charCodeAt(0), b: VOWEL[b] ?? b, c: d.length > 2 ? d.charCodeAt(2) : 0, hangul: d.length > 1 && d.charCodeAt(0) >= 0x1100 && d.charCodeAt(0) < 0x1200 });
  }
  return out;
}

function cost(h, s) {
  if (h.ch === s.ch) return 0;
  if (h.hangul && s.hangul && (h.a !== s.a) + (h.b !== s.b) + (h.c !== s.c) === 1) return NEAR;
  return SUB;
}

// spoken: 말하는 글(줄바꿈 포함). 단어마다 읽는 글자 위치 c 를 기록
export function scriptWords(spoken) {
  const lines = spoken.split('\n');
  const words = [];
  let c = 0;
  lines.forEach((line, li) => {
    for (const text of line.split(/\s+/).filter(Boolean)) {
      if (syllables(text).length) words.push({ text, norm: syllables(text).map((x) => x.ch).join(''), c, line: li });
      c += countChars(text);
    }
  });
  return { words, lines };
}

// 들은 글자 전부를 원고 [lo, hi) 구간의 일부와 맞춘다. 원고의 앞뒤는 자유롭게 잘라 쓴다.
function align(H, S, lo, hi) {
  const m = H.length, n = hi - lo, w = n + 1;
  const tie = 0.01 / m; // 같은 값이면 끼운 말을 뒤쪽으로 보낸다(같은 말이 앞뒤에 있을 때 앞쪽 읽은 말을 원고에 맞춘다)
  const pick = new Uint8Array((m + 1) * w); // 1 맞춤, 2 들은 글자만 있음, 3 원고만 있음
  let prev = new Float32Array(w); // 0행: 원고 앞부분은 거저
  let cur = new Float32Array(w);
  for (let i = 1; i <= m; i++) {
    cur[0] = prev[0] + INS + tie * (m - i);
    pick[i * w] = 2;
    const h = H[i - 1];
    for (let j = 1; j <= n; j++) {
      const diag = prev[j - 1] + cost(h, S[lo + j - 1]);
      const ins = prev[j] + INS + tie * (m - i);
      const del = cur[j - 1] + DEL;
      if (diag <= ins && diag <= del) { cur[j] = diag; pick[i * w + j] = 1; }
      else if (ins <= del) { cur[j] = ins; pick[i * w + j] = 2; }
      else { cur[j] = del; pick[i * w + j] = 3; }
    }
    [prev, cur] = [cur, prev];
  }
  let j = 0;
  for (let k = 1; k <= n; k++) if (prev[k] < prev[j]) j = k; // 마지막 행의 최소
  const ops = [];
  let i = m;
  while (i > 0) {
    const p = pick[i * w + j];
    if (p === 1) { ops.push({ type: 'm', h: i - 1, s: lo + j - 1, cost: cost(H[i - 1], S[lo + j - 1]) }); i--; j--; }
    else if (p === 2) { ops.push({ type: 'i', h: i - 1 }); i--; }
    else { ops.push({ type: 'd', s: lo + j - 1 }); j--; }
  }
  return ops.reverse();
}

// segments: [{startPos, text}]  (startPos: 그 구간을 읽기 시작한 원고 위치, 읽는 글자 수)
export function analyze(spoken, segments) {
  const { words, lines } = scriptWords(spoken);
  const inserts = [], skipped = [];
  if (!words.length) return { inserts, skipped };
  const S = [], firstSyl = [];
  words.forEach((word, wi) => {
    firstSyl.push(S.length);
    for (const x of syllables(word.text)) S.push({ ...x, w: wi });
  });

  for (const seg of segments) {
    const hw = seg.text.split(/\s+/).filter(Boolean);
    const H = [], heardWords = [];
    hw.forEach((text) => {
      const syl = syllables(text);
      if (!syl.length) return;
      heardWords.push(text);
      for (const x of syl) H.push({ ...x, hw: heardWords.length - 1 });
    });
    if (heardWords.length < 2 || H.length < MIN_RUN) continue;
    let sw = words.findIndex((x) => x.c >= seg.startPos - 0.5);
    if (sw < 0) sw = words.length - 1;
    const start = firstSyl[sw];
    const lo = Math.max(0, start - 60);
    const hi = Math.min(S.length, start + Math.ceil(H.length * 1.8) + 200);
    const ops = align(H, S, lo, hi);

    let lastS = -1, run = null, gap = null, delStreak = 0;
    const closeRun = () => {
      if (run && run.n >= MIN_RUN) {
        // 소리를 잘못 들어 원고 글자가 건너뛰어진 것(바꿔 들음)이면 애드립이 아니다
        const replaced = run.n < LONG_RUN && run.delsMark >= run.n * 0.4;
        const fromW = H[run.first].hw, toW = H[run.last].hw;
        if (!replaced && toW > fromW) {
          const list = heardWords.slice(fromW, toW + 1);
          const aw = run.anchor < 0 ? -1 : S[run.anchor].w;
          const center = aw < 0 ? sw : aw;
          const near = new Set(words.slice(Math.max(0, center - 80), center + 80).map((x) => x.norm));
          const known = list.filter((t) => near.has(syllables(t).map((x) => x.ch).join(''))).length;
          const a = aw < 0 ? null : words[aw];
          inserts.push({
            text: list.join(' '),
            after: a ? a.c + countChars(a.text) : 0,
            where: a ? lines[a.line] : '',
            retake: known / list.length >= 0.6, // 원고를 다시 읽은 것으로 보임
          });
        }
      }
      run = null;
    };
    const closeGap = () => {
      if (gap && gap.del >= MIN_SKIP && gap.ins <= gap.del / 3) {
        const fw = S[gap.first].w, tw = S[gap.last].w;
        skipped.push({ text: words.slice(fw, tw + 1).map((x) => x.text).join(' '), after: words[fw].c, line: words[fw].line });
      }
      gap = null;
    };

    for (const op of ops) {
      if (op.type === 'd') {
        gap ??= { first: op.s, last: op.s, del: 0, ins: 0, bridge: 0 };
        gap.bridge = 0;
        gap.del++;
        gap.last = op.s;
        if (run) run.dels++;
        delStreak++;
        continue;
      }
      if (op.type === 'i') { if (gap) gap.ins++; }
      else if (gap && op.cost <= GOOD && ++gap.bridge <= BRIDGE) gap.ins += 0; // 우연히 맞은 글자 한두 개는 건너뜀을 끊지 않는다
      else closeGap();
      if (op.type === 'i' || op.cost > GOOD) {
        // 바로 앞에서 글자가 건너뛰어졌어도 너무 길면(읽지 않고 넘어간 부분) 바꿔 들은 것으로 보지 않는다
        run ??= { anchor: lastS, first: op.h, last: op.h, n: 0, dels: delStreak <= 24 ? delStreak : 0, bridge: 0 };
        run.last = op.h;
        run.delsMark = run.dels;
        run.n++;
        run.bridge = 0;
      } else if (run && ++run.bridge > BRIDGE) closeRun();
      if (op.type === 'm') lastS = op.s;
      delStreak = 0;
    }
    closeRun();
    closeGap();
  }
  return { inserts, skipped };
}
