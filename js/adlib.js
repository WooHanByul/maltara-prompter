// 촬영 중 들은 말과 원고를 견주어, 원고에 없던 말(애드립)과 읽지 않은 부분을 찾는다.
// 화면과 무관한 계산이라 시험할 수 있다.
import { normalize, countChars } from './core.js?v=9';

const DEL = 0.7;       // 원고의 단어를 읽지 않고 건너뛰는 비용. 들은 말을 원고에 없는 말로 보는 비용(1)보다 싸야 건너뜀이 애드립으로 잘못 잡히지 않는다
const MISS = 2;        // 다른 단어끼리 맞추는 비용. 건너뛰고 끼우는 비용(1.7)보다 커서 애드립이 억지로 맞춰지지 않는다
const WEAK = 0.2;      // 이보다 틀리면 확실히 읽은 말로 보지 않는다
const MIN_ADLIB = 2;   // 이만큼 이상 이어져야 애드립 후보
const LONG_ADLIB = 4;  // 이만큼 길면 바로 애드립. 더 짧으면 인식 오류가 아닌지 더 따진다
const MIN_SKIP = 6;    // 이만큼 이상 이어서 안 읽으면 읽지 않은 부분

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(diag + (a[i - 1] === b[j - 1] ? 0 : 1), row[j] + 1, row[j - 1] + 1);
      diag = up;
    }
  }
  return row[b.length];
}

// 단어 하나가 서로 같은 말로 들릴 만한가: 0(같음)~0.34(조금 다름), 아니면 MISS
function wordCost(a, b) {
  if (a === b) return 0;
  const longer = Math.max(a.length, b.length);
  if (Math.abs(a.length - b.length) > longer * 0.34) return MISS;
  const ratio = distance(a, b) / longer;
  return ratio <= 0.34 ? ratio : MISS;
}

// spoken: 말하는 글(줄바꿈 포함). 단어마다 읽는 글자 위치 c 를 기록
export function scriptWords(spoken) {
  const lines = spoken.split('\n');
  const words = [];
  let c = 0;
  lines.forEach((line, li) => {
    for (const text of line.split(/\s+/).filter(Boolean)) {
      const norm = normalize(text);
      if (norm) words.push({ text, norm, c, line: li });
      c += countChars(text);
    }
  });
  return { words, lines };
}

// 들은 말 전부를 원고 [lo, hi) 구간의 일부와 맞춘다. 원고의 앞뒤는 자유롭게 잘라 쓴다.
function align(heard, words, lo, hi) {
  const m = heard.length, n = hi - lo, w = n + 1;
  const pick = new Uint8Array((m + 1) * w); // 1 맞춤, 2 들은 말만 있음, 3 원고만 있음
  let prev = new Float32Array(w); // 0행: 원고 앞부분은 거저
  let cur = new Float32Array(w);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    pick[i * w] = 2;
    for (let j = 1; j <= n; j++) {
      const diag = prev[j - 1] + wordCost(heard[i - 1].norm, words[lo + j - 1].norm);
      const ins = prev[j] + 1;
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
    if (p === 1) { ops.push({ type: 'm', h: i - 1, s: lo + j - 1, cost: wordCost(heard[i - 1].norm, words[lo + j - 1].norm) }); i--; j--; }
    else if (p === 2) { ops.push({ type: 'i', h: i - 1 }); i--; }
    else { ops.push({ type: 'd', s: lo + j - 1 }); j--; }
  }
  return ops.reverse();
}

// segments: [{startPos, text}]  (startPos: 그 구간을 읽기 시작한 원고 위치, 읽는 글자 수)
export function analyze(spoken, segments) {
  const { words, lines } = scriptWords(spoken);
  const inserts = [], skipped = [];
  for (const seg of segments) {
    const heard = seg.text.split(/\s+/).map((text) => ({ text, norm: normalize(text) })).filter((x) => x.norm);
    if (heard.length < MIN_ADLIB || !words.length) continue;
    let start = words.findIndex((x) => x.c >= seg.startPos - 0.5);
    if (start < 0) start = words.length - 1;
    const lo = Math.max(0, start - 20);
    const hi = Math.min(words.length, start + Math.ceil(heard.length * 1.8) + 60);
    const ops = align(heard, words, lo, hi);

    let lastS = -1, run = null, gap = null, afterDel = false;
    const closeRun = () => {
      const text = run ? heard.slice(run.first, run.last + 1).map((x) => x.text).join(' ') : '';
      // 짧은 말은 단어 하나를 둘로 잘못 들은 경우(원고 단어가 건너뛰어진 것으로 보임)를 빼고, 글자 수도 따진다
      const real = run && (run.ins >= LONG_ADLIB || (run.ins >= MIN_ADLIB && run.dels === 0 && countChars(text) >= 6));
      if (real) {
        const near = new Set(words.slice(Math.max(0, (run.anchor < 0 ? lo : run.anchor) - 80), (run.anchor < 0 ? lo : run.anchor) + 80).map((x) => x.norm));
        const known = heard.slice(run.first, run.last + 1).filter((x) => near.has(x.norm)).length;
        const a = run.anchor < 0 ? null : words[run.anchor];
        inserts.push({
          text,
          after: a ? a.c + countChars(a.text) : 0,
          where: a ? lines[a.line] : '',
          retake: known / (run.last - run.first + 1) >= 0.6, // 원고를 다시 읽은 것으로 보임
        });
      }
      run = null;
    };
    const closeGap = () => {
      if (gap && gap.del >= MIN_SKIP && gap.ins <= gap.del / 3) {
        const first = words[gap.first];
        skipped.push({ text: words.slice(gap.first, gap.first + gap.del).map((x) => x.text).join(' '), after: first.c, line: first.line });
      }
      gap = null;
    };
    for (const op of ops) {
      if (op.type === 'd') {
        gap ??= { first: op.s, del: 0, ins: 0 };
        gap.del++;
        if (run) run.dels++;
        afterDel = true;
        continue;
      }
      if (op.type === 'i') { if (gap) gap.ins++; }
      else closeGap();
      if (op.type === 'i' || op.cost > WEAK) {
        run ??= { anchor: lastS, first: op.h, last: op.h, ins: 0, dels: afterDel ? 1 : 0 };
        run.last = op.h;
        if (op.type === 'i') run.ins++;
        if (op.type === 'i' && run.firstIns === undefined) run.first = run.firstIns = op.h;
      } else closeRun();
      if (op.type === 'm') lastS = op.s;
      afterDel = false;
    }
    closeRun();
    closeGap();
  }
  return { inserts, skipped };
}
