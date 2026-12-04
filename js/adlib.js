// 촬영 중 들은 말과 원고를 견주어, 원고에 없던 말(애드립)과 읽지 않은 부분을 찾는다.
// 화면과 무관한 계산이라 시험할 수 있다.
// 띄어쓰기를 다르게 듣거나(딜레이스피커/딜레이 스피커) 소리가 비슷한 글자로 잘못 듣는 일이 잦아서
// 단어가 아니라 글자(음절) 단위로 맞춘다.
import { countChars } from './core.js?v=16';

const INS = 1;          // 들은 글자가 원고에 없음
const OPEN = 4;         // 원고를 읽지 않고 건너뛰기 시작하는 비용(글자 4개를 제대로 읽어야 본전)
const DEL_ONE = 0.9;    // 한두 글자만 빠뜨리고 읽은(또는 못 들은) 경우. 긴 건너뜀(OPEN+DEL)보다 이쪽이 싼 것은 다섯 글자까지
const DEL = 0.12;       // 건너뛴 글자 하나마다 드는 비용. 한두 줄 통째로 건너뛰는 일이 흔해서 아주 싸다
const SUB = 1.1;        // 전혀 다른 글자끼리 맞춤. 끼우고(1) 건너뛰는(0.7) 것보다 싸야 억지로 맞춰지지 않고, 단독으로는 INS 보다 비싸다
const NEAR = 0.35;      // 소리가 비슷한 글자(자모 하나만 다름)
const GOOD = 0.4;       // 이 이하면 제대로 읽은 글자로 본다
const MIN_RUN = 6;      // 이만큼 이상 이어서 원고에 없으면 애드립 후보(두 단어 안팎)
const LONG_RUN = 16;    // 이만큼 길면 건너뛴 글자와 겹쳐도 애드립으로 본다
const MIN_WORD = 2;     // 한 단어짜리 애드립의 최소 글자 수(앞뒤를 원고대로 읽었고, 원고 글자와 맞춰지지 않은 말만)
const BREAK = 0.06;     // 맞춤이 끊겼다가 새로 시작하는 비용. 같은 단어가 애드립 안에도 있을 때 이어 읽은 쪽에 맞추게 한다
const MIN_STRETCH = 3;  // 이만큼 이어서 맞아야 읽은 글자로 본다
const BRIDGE = 2;       // 애드립 사이에 우연히 맞은 글자가 이만큼 이하면 한 덩어리로 본다
const MIN_SPAN = 8;     // 구간 사이의 건너뜀을 믿으려면 양쪽 구간에서 이만큼은 원고와 맞아야 한다
const MIN_SKIP = 14;    // 이만큼 이상 이어서 안 읽으면 읽지 않은 부분

// ㅐ/ㅔ, ㅒ/ㅖ 는 소리가 같다
const VOWEL = { 0x1162: 0x1166, 0x1164: 0x1168 };

export function syllables(text) {
  const out = [];
  for (const ch of text.normalize('NFC').toLowerCase()) {
    if (!/[\p{L}\p{N}]/u.test(ch)) continue;
    const d = ch.normalize('NFD');
    const b = d.length > 1 ? d.charCodeAt(1) : 0;
    out.push({ ch, a: d.charCodeAt(0), b: VOWEL[b] ?? b, c: d.length > 2 ? d.charCodeAt(2) : 0, hangul: d.length > 1 && d.charCodeAt(0) >= 0x1100 && d.charCodeAt(0) < 0x1200 });
  }
  return out;
}

export function cost(h, s) {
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
// 원고를 통째로 건너뛰는 일이 흔해서 건너뜀은 시작에 비용(OPEN)을 크게, 이어지는 글자에는 작게(DEL) 매긴다.
// 칸마다 "맞춤으로 끝나는 길(M)"과 "그 밖(O)"을 따로 셈해서, 맞춤이 끊겼다가 다시 시작하면 BREAK 를 더한다.
function align(H, S, lo, hi) {
  const m = H.length, n = hi - lo, w = n + 1;
  const tie = 0.01 / m; // 비용이 같으면 끼운 말을 뒤쪽으로 보낸다. BREAK 보다 훨씬 작아서 이어 읽은 쪽이 먼저다
  const pm = new Uint8Array((m + 1) * w); // M 로 끝난 칸: 1 앞 칸이 M, 2 앞 칸이 O
  const po = new Uint8Array((m + 1) * w); // O 로 끝난 칸. 비트 0-1: 0 원고 글자 하나만 건너뜀, 1 다르게 들음, 2 들은 말만 있음, 3 원고만 있음(긴 건너뜀) / 4: 건너뜀이 앞 칸에서 이어짐 / 8: 앞 칸이 M / 16: 이 칸은 M 쪽이 더 쌈
  let mPrev = new Float32Array(w).fill(Infinity), oPrev = new Float32Array(w); // 0행: 원고 앞부분은 거저
  let mCur = new Float32Array(w), oCur = new Float32Array(w);
  for (let i = 1; i <= m; i++) {
    mCur[0] = Infinity;
    oCur[0] = Math.min(mPrev[0], oPrev[0]) + INS + tie * (m - i);
    po[i * w] = 2 | (mPrev[0] <= oPrev[0] ? 8 : 0);
    const h = H[i - 1];
    let e = Infinity; // 건너뜀이 이어지는 중일 때의 비용
    for (let j = 1; j <= n; j++) {
      const left = Math.min(mCur[j - 1], oCur[j - 1]);
      const c4 = e <= left + OPEN ? 4 : 0; // 이 칸의 건너뜀이 앞 칸에서 이어지는가(어느 쪽을 골랐든 기록)
      e = Math.min(e, left + OPEN) + DEL;
      const c = cost(h, S[lo + j - 1]);
      let mv = Infinity, mp = 0;
      let sub = Infinity;
      const dFromM = mPrev[j - 1] <= oPrev[j - 1];
      if (c <= GOOD) {
        const a = mPrev[j - 1] + c, b = oPrev[j - 1] + c + BREAK;
        if (a <= b) { mv = a; mp = 1; } else { mv = b; mp = 2; }
      } else sub = Math.min(mPrev[j - 1], oPrev[j - 1]) + c;
      const iFromM = mPrev[j] <= oPrev[j];
      const ins = Math.min(mPrev[j], oPrev[j]) + INS + tie * (m - i);
      const one = left + DEL_ONE; // 원고 글자 하나만 건너뜀
      let ov, op;
      if (sub <= ins && sub <= e && sub <= one) { ov = sub; op = 1 | (dFromM ? 8 : 0); }
      else if (ins <= e && ins <= one) { ov = ins; op = 2 | (iFromM ? 8 : 0); }
      else if (one <= e) { ov = one; op = 0 | (mCur[j - 1] <= oCur[j - 1] ? 8 : 0); }
      else { ov = e; op = 3; }
      mCur[j] = mv; oCur[j] = ov;
      pm[i * w + j] = mp;
      po[i * w + j] = op | c4 | (mv <= ov ? 16 : 0);
    }
    [mPrev, mCur] = [mCur, mPrev];
    [oPrev, oCur] = [oCur, oPrev];
  }
  let j = 0;
  for (let k = 1; k <= n; k++) if (Math.min(mPrev[k], oPrev[k]) < Math.min(mPrev[j], oPrev[j])) j = k; // 마지막 행의 최소
  const ops = [];
  let i = m;
  let st = (po[m * w + j] & 16) ? 'M' : 'O';
  let inGap = false; // 건너뜀이 이어지는 중
  while (i > 0) {
    const idx = i * w + j;
    if (st === 'M') {
      ops.push({ type: 'm', h: i - 1, s: lo + j - 1, cost: cost(H[i - 1], S[lo + j - 1]) });
      st = pm[idx] === 1 ? 'M' : 'O';
      i--; j--;
      continue;
    }
    const p = po[idx];
    if (!inGap && (p & 3) === 0) { // 원고 글자 하나만 건너뜀
      ops.push({ type: 'd', s: lo + j - 1 });
      st = (p & 8) ? 'M' : 'O';
      j--;
    } else if (inGap || (p & 3) === 3) {
      ops.push({ type: 'd', s: lo + j - 1 });
      j--;
      inGap = !!(p & 4);
      if (!inGap) st = (po[i * w + j] & 16) ? 'M' : 'O'; // 건너뜀이 시작된 칸의 상태
    } else if ((p & 3) === 1) {
      ops.push({ type: 'm', h: i - 1, s: lo + j - 1, cost: cost(H[i - 1], S[lo + j - 1]) });
      st = (p & 8) ? 'M' : 'O';
      i--; j--;
    } else {
      ops.push({ type: 'i', h: i - 1 });
      st = (p & 8) ? 'M' : 'O';
      i--;
    }
  }
  return ops.reverse();
}

// 우연히 한두 글자만 맞은 곳은 읽은 것으로 치지 않는다 (건너뛴 부분이나 애드립 가장자리에 흩어진 우연한 일치)
function settle(ops) {
  const out = [];
  const good = (op) => op.type === 'm' && op.cost <= GOOD;
  for (let k = 0; k < ops.length;) {
    if (!good(ops[k])) { out.push(ops[k++]); continue; }
    let e = k;
    while (e < ops.length && good(ops[e])) e++;
    for (const op of ops.slice(k, e)) {
      if (e - k >= MIN_STRETCH) out.push(op);
      else out.push({ type: 'd', s: op.s }, { type: 'i', h: op.h });
    }
    k = e;
  }
  return out;
}

// segments: [{startPos, text}]  (startPos: 그 구간을 읽기 시작한 원고 위치, 읽는 글자 수)
export function analyze(spoken, segments) {
  const { words, lines } = scriptWords(spoken);
  const inserts = [], skipped = [];
  if (!words.length) return { inserts, skipped };
  // 애드립이 어디에 들어가는지 보여 주려고, 앞뒤 원고 글을 준비한다
  const byLine = new Map();
  for (const w of words) { if (!byLine.has(w.line)) byLine.set(w.line, []); byLine.get(w.line).push(w); }
  const joinWords = (ws) => ws.map((x) => x.text).join(' ');
  const contextAround = (a) => {
    if (!a) { const first = words[0]; return { before: '', next: joinWords(byLine.get(first.line)), mid: false }; }
    const row = byLine.get(a.line);
    const at = row.indexOf(a);
    const rest = row.slice(at + 1);
    if (rest.length) return { before: joinWords(row.slice(0, at + 1)), next: joinWords(rest), mid: true };
    const nextWord = words.find((x) => x.line > a.line);
    return { before: joinWords(row), next: nextWord ? joinWords(byLine.get(nextWord.line)) : '', mid: false };
  };
  const S = [], firstSyl = [];
  words.forEach((word, wi) => {
    firstSyl.push(S.length);
    for (const x of syllables(word.text)) S.push({ ...x, w: wi });
  });

  const spans = []; // 구간마다 원고에서 읽은 첫·끝 글자 (구간 사이에 건너뛴 줄을 찾는 데 쓴다)
  for (const seg of segments) {
    spans.push(null);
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
    // 위치를 잘못 따라간 곳이 있어도 찾도록 앞뒤를 넓게 본다 (계산량이 너무 크면 줄인다)
    const reach = Math.max(120, Math.floor(30e6 / H.length / 2 - H.length));
    const lo = Math.max(0, start - Math.min(500, reach));
    const hi = Math.min(S.length, start + Math.ceil(H.length * 2) + Math.min(500, reach));
    const ops = settle(align(H, S, lo, hi));
    const read = ops.filter((op) => op.type === 'm' && op.cost <= GOOD);
    if (read.length >= MIN_SPAN) spans[spans.length - 1] = { first: read[0].s, last: read.at(-1).s };

    const bad = new Set();
    let lastS = -1, run = null, gap = null, delStreak = 0;
    // 한 단어 애드립: 앞뒤를 원고대로 읽었고, 그 단어의 글자가 전부 원고에 맞춰지지 않은 채 끼어든 경우만
    // (원고 글자를 잘못 들은 것이나, 건너뛴 부분 옆에서 생긴 것은 제외)
    const oneWord = (r, followed) => {
      if (!followed || r.anchor < 0 || r.subs || r.dels || r.n < MIN_WORD) return false;
      const wi = H[r.first].hw;
      return H[r.last].hw === wi && H.filter((x) => x.hw === wi).length === r.n;
    };
    const closeRun = (followed = false) => {
      if (run && (run.n >= MIN_RUN || oneWord(run, followed))) {
        // 소리를 잘못 들어 원고 글자가 건너뛰어진 것(바꿔 들음)이면 애드립이 아니다
        const replaced = run.n < LONG_RUN && run.delsMark >= run.n * 0.4;
        let fromW = H[run.first].hw, toW = H[run.last].hw;
        // 가장자리 단어가 대부분 원고와 맞았으면(애드립 바로 앞뒤에 읽은 말) 애드립에서 뺀다
        const mostlyBad = (wi) => { const hs = H.filter((x) => x.hw === wi); return hs.filter((x) => bad.has(x)).length * 2 >= hs.length; };
        while (fromW < toW && !mostlyBad(fromW)) fromW++;
        while (toW > fromW && !mostlyBad(toW)) toW--;
        const short = run.n < MIN_RUN;
        if (!replaced && (toW > fromW || short)) {
          const list = heardWords.slice(fromW, toW + 1);
          const aw = run.anchor < 0 ? -1 : S[run.anchor].w;
          const center = aw < 0 ? sw : aw;
          const near = new Set(words.slice(Math.max(0, center - 80), center + 80).map((x) => x.norm));
          const known = list.filter((t) => near.has(syllables(t).map((x) => x.ch).join(''))).length;
          const a = aw < 0 ? null : words[aw];
          const ctx = contextAround(a);
          inserts.push({
            text: list.join(' '),
            after: a ? a.c + countChars(a.text) : 0,
            where: a ? lines[a.line] : '',
            before: ctx.before, // 애드립 바로 앞 원고 글 (같은 줄 안)
            next: ctx.next, // 애드립 바로 뒤 원고 글 (줄 끝이면 다음 줄)
            mid: ctx.mid, // 줄 중간에 끼는가
            retake: known / list.length >= 0.6, // 원고를 다시 읽은 것으로 보임
            short, // 한 단어: 인식 오류일 수 있음
          });
        }
      }
      run = null;
    };
    const closeGap = () => {
      if (gap && gap.del >= MIN_SKIP && gap.ins <= gap.del / 3) {
        const fw = S[gap.first].w, tw = S[gap.last].w;
        const text = words.slice(fw, tw + 1).map((x) => x.text).join(' ');
        skipped.push({ text, after: words[fw].c, to: words[fw].c + countChars(text), line: words[fw].line });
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
        bad.add(H[op.h]);
        // 바로 앞에서 글자가 건너뛰어졌어도 너무 길면(읽지 않고 넘어간 부분) 바꿔 들은 것으로 보지 않는다
        run ??= { anchor: lastS, first: op.h, last: op.h, n: 0, dels: delStreak <= 24 ? delStreak : 0, bridge: 0, subs: 0 };
        if (op.type === 'm') run.subs++;
        run.last = op.h;
        run.delsMark = run.dels;
        run.n++;
        run.bridge = 0;
      } else if (run && ++run.bridge > BRIDGE) closeRun(true);
      if (op.type === 'm') lastS = op.s;
      delStreak = 0;
    }
    closeRun();
    closeGap();
  }
  // 읽는 곳을 앞으로 건너뛰면 새 구간이 시작된다. 앞 구간이 끝난 줄과 다음 구간이 시작된 줄 사이의 줄들은 읽지 않은 것이다
  // (줄 일부만 건너뛴 것은 못 들은 말일 수 있어 세지 않고, 통째로 건너뛴 줄만 센다)
  for (let k = 1; k < spans.length; k++) {
    const a = spans[k - 1], b = spans[k];
    if (!a || !b) continue;
    const from = words[S[a.last].w].line, to = words[S[b.first].w].line;
    const ws = words.filter((x) => x.line > from && x.line < to);
    if (!ws.length || ws.reduce((n, x) => n + syllables(x.text).length, 0) < MIN_SKIP) continue;
    const end = ws.at(-1);
    skipped.push({ text: ws.map((x) => x.text).join(' '), after: ws[0].c, to: end.c + countChars(end.text), line: ws[0].line });
  }
  skipped.sort((x, y) => x.after - y.after);
  return { inserts, skipped };
}
