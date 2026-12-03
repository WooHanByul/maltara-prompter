const DEFAULTS = { cpm: 300, size: 64, line: 1.45, margin: 8, guide: 30, countdown: 3, smooth: 0.6, mirrorX: false, mirrorY: false, showGuide: true, mode: 'voice', liveAdlib: false, showTimecode: true, tcSize: 52 };

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem('maltara-settings') || '{}');
    if (saved.tcSize === 30 || saved.tcSize === 39) delete saved.tcSize; // 옛 기본값이 저장돼 있으면 새 기본값을 쓴다
    return { ...DEFAULTS, ...saved };
  }
  catch { return { ...DEFAULTS }; }
}
export const settings = load();
export function saveSettings() {
  try { localStorage.setItem('maltara-settings', JSON.stringify(settings)); } catch { /* 저장이 막혀도 계속 사용 */ }
}
