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
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);

// onText(최근 말, 이번 시험 전체 말), onState(안내문)
export function createRecognizer({ onText, onState }) {
  let rec = null;
  let wanted = false;
  let timer = 0;
  let fails = 0;
  let history = '';

  function begin() {
    const R = Recognition();
    const r = new R();
    let session = '';
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;
    r.onstart = () => { if (rec === r) onState('듣는 중'); };
    r.onresult = (e) => {
      if (rec !== r) return;
      fails = 0;
      const parts = Array.from(e.results, (x) => x[0].transcript);
      session = parts.join(' ');
      onText(parts.slice(-3).join(' '), `${history} ${session}`.trim());
    };
    r.onerror = (e) => {
      if (rec !== r || e.error === 'aborted') return;
      if (FATAL.has(e.error)) wanted = false;
      if (e.error !== 'no-speech') { fails++; onState(ERRORS[e.error] || `인식 오류: ${e.error}`); }
    };
    r.onend = () => {
      if (rec !== r) return;
      history = `${history} ${session}`.trim();
      if (!wanted) return;
      if (fails >= 5) { wanted = false; onState('음성 인식이 계속 실패해 멈췄습니다.'); return; }
      onState('다시 연결 중');
      timer = setTimeout(begin, 250 + fails * 700);
    };
    rec = r;
    try { r.start(); }
    catch (e) { wanted = false; onState(`음성 인식을 시작할 수 없습니다: ${e.message}`); }
  }

  return {
    start() {
      if (!voiceSupported()) { onState('이 브라우저는 음성 인식을 지원하지 않습니다.'); return; }
      if (wanted) return;
      wanted = true;
      fails = 0;
      history = '';
      begin();
    },
    stop() {
      wanted = false;
      clearTimeout(timer);
      const r = rec;
      rec = null;
      try { r?.abort(); } catch { /* 이미 멈춤 */ }
    },
  };
}
