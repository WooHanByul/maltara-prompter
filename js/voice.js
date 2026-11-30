// 브라우저 음성 인식 (한국어). 끊기면 다시 시작한다.
const Recognition = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const voiceSupported = () => Boolean(Recognition());

const ERRORS = {
  'not-allowed': '마이크 사용이 허용되지 않았습니다. 사이트 설정에서 마이크를 허용해 주세요.',
  'service-not-allowed': '음성 인식을 쓸 수 없습니다. 받아쓰기(Siri) 설정을 확인하고 Safari에서 열어 주세요.',
  'audio-capture': '마이크를 찾을 수 없습니다.',
  network: '음성 인식 서버에 연결할 수 없습니다. 인터넷을 확인해 주세요.',
  'language-not-supported': '이 기기는 한국어 음성 인식을 지원하지 않습니다.',
};

// 기기에서 무슨 일이 있었는지 확인하는 기록 (들은 말은 남기지 않는다)
export const voiceLog = [];
let connections = 0;
function note(text) {
  voiceLog.push(`${new Date().toTimeString().slice(0, 8)} ${text}`);
  if (voiceLog.length > 120) voiceLog.shift();
}
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);

// onText(최근 말, 이번 시험 전체 말), onState(안내문)
export function createRecognizer({ onText, onState }) {
  let rec = null;
  let wanted = false;
  let timer = 0;
  let fails = 0;
  let history = '';
  let session = '';
  let skipped = 0; // 이번 접속에서 버릴 앞부분 길이
  let worked = false; // 한 번이라도 인식이 시작됐는지

  let heardAt = 0;

  // 조용하다는 이유로는 다시 접속하지 않는다. 아이패드에서 저절로 다시 연 접속은
  // 마이크만 켜지고 결과가 오지 않아, 멀쩡한 접속을 끊으면 오히려 멈춘다.
  function schedule() {
    history = `${history} ${session}`.trim();
    session = '';
    onState('다시 연결 중');
    clearTimeout(timer);
    timer = setTimeout(begin, Math.min(1000 + fails * 700, 5000));
  }

  function begin() {
    const R = Recognition();
    const r = new R();
    session = '';
    skipped = 0;
    r.id = ++connections;
    let first = true;
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;
    r.onstart = () => { if (rec !== r) return; note(`#${r.id} 시작됨`); worked = true; onState('듣는 중'); };
    for (const [event, label] of [['onaudiostart', '소리 입력 시작'], ['onspeechstart', '말소리 감지'], ['onspeechend', '말소리 끝'], ['onaudioend', '소리 입력 끝']]) {
      r[event] = () => note(`#${r.id} ${label}`);
    }
    r.onresult = (e) => {
      if (rec !== r) return;
      if (first || Date.now() - heardAt > 3000) note(`#${r.id} ${first ? '첫 결과' : '결과 다시 옴'}`);
      first = false;
      heardAt = Date.now();
      fails = 0;
      worked = true;
      const parts = Array.from(e.results, (x) => x[0].transcript);
      session = parts.join(' ');
      skipped = Math.min(skipped, session.length);
      const recent = parts.slice(-3).join(' ');
      const fresh = session.slice(skipped);
      onText(fresh.length < recent.length ? fresh : recent, `${history} ${session}`.trim());
    };
    r.onerror = (e) => {
      if (rec !== r) return;
      note(`#${r.id} 오류 ${e.error}`);
      if (e.error === 'aborted') return;
      // 권한 거부와 처음부터 안 되는 경우만 포기하고, 쓰다가 난 오류는 다시 시도한다
      if (e.error === 'not-allowed' || (FATAL.has(e.error) && !worked)) wanted = false;
      if (e.error !== 'no-speech') { fails++; onState(ERRORS[e.error] || `인식 오류: ${e.error}`); }
    };
    r.onend = () => {
      if (rec !== r) return;
      note(`#${r.id} 종료`);
      rec = null;
      if (!wanted) return;
      schedule();
    };
    rec = r;
    note(`#${r.id} 접속 시도`);
    try { r.start(); }
    catch (e) {
      if (!worked) { wanted = false; onState(`음성 인식을 시작할 수 없습니다: ${e.message}`); return; }
      note(`#${r.id} 시작 실패 ${e.message}`);
      fails++;
      rec = null;
      schedule();
    }
  }

  return {
    start() {
      if (!voiceSupported()) { onState('이 브라우저는 음성 인식을 지원하지 않습니다.'); return; }
      if (wanted) return;
      wanted = true;
      fails = 0;
      history = '';
      session = '';
      worked = false;
      begin();
    },
    // 지금까지 들은 말은 위치 찾기에 쓰지 않는다 (마이크는 끊지 않는다)
    skip() { skipped = session.length; },
    stop() {
      if (wanted) note('인식 끔');
      wanted = false;
      clearTimeout(timer);
      const r = rec;
      rec = null;
      try { r?.abort(); } catch { /* 이미 멈춤 */ }
    },
  };
}
