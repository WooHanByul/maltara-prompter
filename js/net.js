// 오프라인 저장 등록과 연결 상태 표시
const $ = (id) => document.getElementById(id);
const PING_SECONDS = 20;
let cacheReady = false, lastMs = null, probing = false, unreachable = false;

const TYPES = { wifi: 'Wi-Fi', cellular: '모바일 데이터', ethernet: '유선', bluetooth: '블루투스(테더링)', none: '없음' };
const EFFECTIVE = { 'slow-2g': '아주 느림', '2g': '느림', '3g': '보통', '4g': '빠름' };

// 브라우저가 알려 주는 연결 종류. 아이패드 Safari는 알려 주지 않는다.
function connectionInfo() {
  const c = navigator.connection;
  if (!c) return null;
  const parts = [];
  if (c.type) parts.push(TYPES[c.type] || c.type);
  if (c.effectiveType) parts.push(`${c.effectiveType} 수준(${EFFECTIVE[c.effectiveType] || ''})`);
  if (c.saveData) parts.push('데이터 절약');
  return parts.length ? parts.join(' · ') : null;
}

export function describe(online, ms, ready, info, noReply = false) {
  const speed = ms == null ? '' : ms < 150 ? '빠름' : ms < 500 ? '보통' : '느림';
  const head = !online ? '🔴 오프라인' : noReply ? '🟠 연결 불안정 · 응답 없음' : `🟢 온라인${ms == null ? '' : ` · 응답 ${ms}ms (${speed})`}`;
  const store = ready ? '오프라인 저장 완료' : '오프라인 저장 준비 중';
  const kind = info || '연결 종류(Wi-Fi/LTE/5G/핫스팟)는 이 브라우저가 알려 주지 않습니다';
  return { text: head, title: `${head}\n${store}\n${kind}`, online, slow: online && (noReply || (ms != null && ms >= 500)) };
}

function paint() {
  const el = $('net');
  if (!el) return;
  const d = describe(navigator.onLine, lastMs, cacheReady, connectionInfo(), unreachable);
  el.textContent = `${d.text}${cacheReady ? ' · 💾' : ''}`;
  el.title = d.title;
  el.className = d.online ? (d.slow ? 'slow' : 'on') : 'off';
}

async function probe() {
  if (probing) return;
  probing = true;
  if (!navigator.onLine) { lastMs = null; unreachable = false; probing = false; paint(); return; }
  const t0 = performance.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    await fetch(`manifest.webmanifest?ping=${Date.now()}`, { cache: 'no-store', signal: ctl.signal });
    lastMs = Math.round(performance.now() - t0);
    unreachable = false;
  } catch { lastMs = null; unreachable = true; } // 응답이 없으면 온라인 표시여도 실제로는 불안정
  clearTimeout(timer);
  probing = false;
  paint();
}

export async function initNet() {
  const version = new URL(import.meta.url).searchParams.get('v') || '0'; // 파일 주소의 번호와 같게
  paint();
  window.addEventListener('online', probe);
  window.addEventListener('offline', () => { lastMs = null; paint(); });
  navigator.connection?.addEventListener?.('change', paint);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) probe(); });
  setInterval(() => { if (!document.hidden) probe(); }, PING_SECONDS * 1000);
  probe();
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register(`sw.js?v=${version}`);
    await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    cacheReady = keys.includes(`maltara-${version}`);
    const poll = setInterval(async () => { // 처음 설치할 때 파일을 담는 중일 수 있어 잠시 기다린다
      cacheReady = (await caches.keys()).includes(`maltara-${version}`);
      paint();
      if (cacheReady) clearInterval(poll);
    }, 1500);
    paint();
  } catch { /* 오프라인 저장을 쓸 수 없는 환경: 표시만 한다 */ }
}
