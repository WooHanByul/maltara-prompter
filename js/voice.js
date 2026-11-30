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
const SILENCE_LIMIT = 12000;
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
  let watchdog = 0;
  let worked = false; // 한 번이라도 인식이 시작됐는지

  // 아이패드에서는 알림 없이 인식이 멈추기도 해서, 한동안 소식이 없으면 새로 접속한다
  function watch() {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      if (!wanted) return;
      const old = rec;
      rec = null;
      try { old?.abort(); } catch { /* 이미 멈춤 */ }
      reconnect();
    }, SILENCE_LIMIT);
  }
  function reconnect() {
    history = `${history} ${session}`.trim();
    session = '';
    onState('다시 연결 중');
    clearTimeout(timer);
    clearTimeout(watchdog);
    timer = setTimeout(begin, Math.min(250 + fails * 700, 5000));
  }

  function begin() {
    const R = Recognition();
    const r = new R();
    session = '';
    skipped = 0;
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;
    r.onstart = () => { if (rec !== r) return; worked = true; watch(); onState('듣는 중'); };
    r.onresult = (e) => {
      if (rec !== r) return;
      fails = 0;
      worked = true;
      watch();
      const parts = Array.from(e.results, (x) => x[0].transcript);
      session = parts.join(' ');
      skipped = Math.min(skipped, session.length);
      const recent = parts.slice(-3).join(' ');
      const fresh = session.slice(skipped);
      onText(fresh.length < recent.length ? fresh : recent, `${history} ${session}`.trim());
    };
    r.onerror = (e) => {
      if (rec !== r || e.error === 'aborted') return;
      // 권한 거부와 처음부터 안 되는 경우만 포기하고, 쓰다가 난 오류는 다시 시도한다
      if (e.error === 'not-allowed' || (FATAL.has(e.error) && !worked)) wanted = false;
      if (e.error !== 'no-speech') { fails++; onState(ERRORS[e.error] || `인식 오류: ${e.error}`); }
    };
    r.onend = () => {
      if (rec !== r) return;
      if (!wanted) { clearTimeout(watchdog); return; }
      reconnect();
    };
    rec = r;
    watch();
    try { r.start(); }
    catch (e) {
      if (!worked) { wanted = false; clearTimeout(watchdog); onState(`음성 인식을 시작할 수 없습니다: ${e.message}`); return; }
      fails++;
      rec = null;
      reconnect();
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
      wanted = false;
      clearTimeout(timer);
      clearTimeout(watchdog);
      const r = rec;
      rec = null;
      try { r?.abort(); } catch { /* 이미 멈춤 */ }
    },
  };
}
