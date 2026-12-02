const DEFAULTS = { cpm: 300, size: 64, line: 1.45, margin: 8, guide: 30, countdown: 3, smooth: 0.6, mirrorX: false, mirrorY: false, showGuide: true, mode: 'voice', liveAdlib: false, showTimecode: true, tcSize: 30 };

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('maltara-settings') || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
export const settings = load();
export function saveSettings() {
  try { localStorage.setItem('maltara-settings', JSON.stringify(settings)); } catch { /* 저장이 막혀도 계속 사용 */ }
}
