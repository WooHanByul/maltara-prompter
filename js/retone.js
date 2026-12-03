// 촬영 대기 중에 어투를 다시 쓰는 화면 (Claude 앱에 요청문을 보내고 결과를 받아 온다)
import * as P from './prompts.js?v=15';
import { toElement, scriptToPlain, replaceSection } from './doc.js?v=15';
import { countChars, formatTime } from './core.js?v=15';
import { settings } from './settings.js?v=15';

const $ = (id) => document.getElementById(id);
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장 공간 부족 */ } };
const LEVELS = [[0, '없음'], [25, '살짝 25'], [50, '보통 50'], [75, '강하게 75'], [100, '아주 100']];

// api: { script(), html(), create(title, html), replace(html), restart(), pause() }
export function initRetone(api) {
  const dialog = $('retoneDlg');
  const base = read('maltara-options', {});
  // 처음에는 원고 도우미에서 고른 말투를 이어받는다
  const state = {
    tones: { ...(base.tones || P.DEFAULT_OPTIONS.tones) },
    speech: P.speechOf(base.speech),
    notes: '',
    ...read('maltara-retone', {}),
  };
  const keep = () => write('maltara-retone', state);
  const status = (text) => { $('rtStatus').textContent = text; };

  const section = () => ($('rtScope').value === 'all' ? null : Number($('rtScope').value));
  const sectionName = () => ($('rtScope').value === 'all' ? '' : $('rtScope').selectedOptions[0].textContent.replace(/^부분: /, ''));

  function renderTones() {
    $('rtTones').replaceChildren(...P.TONES.map((name) => {
      const select = document.createElement('select');
      select.append(...LEVELS.map(([v, t]) => new Option(t, v)));
      select.value = state.tones[name] || 0;
      const label = document.createElement('label');
      label.className = select.value > 0 ? 'on' : '';
      label.append(name, select);
      select.onchange = () => {
        state.tones[name] = Number(select.value);
        label.className = state.tones[name] ? 'on' : '';
        keep();
      };
      return label;
    }));
  }

  const preview = () => {
    const r = P.parseResult($('rtResult').value, api.script().title);
    const original = countChars(scriptToPlain(api.html(), section()));
    const lines = r.scripts[0] ? [(() => {
      const chars = countChars(toElement(r.scripts[0].html).textContent);
      const diff = original ? Math.round(((chars - original) / original) * 100) : 0;
      return `새 글 ${chars.toLocaleString()}자, 약 ${formatTime((chars / settings.cpm) * 60)} (원래 ${original.toLocaleString()}자, ${diff > 0 ? '+' : ''}${diff}%)`;
    })()] : [];
    if (r.scripts.length && !r.complete) lines.push('⚠ 끝 표시가 없습니다. 답변이 잘렸거나 일부만 복사했는지 확인하세요.');
    $('rtPreview').textContent = lines.join('\n');
    return r;
  };

  async function copy() {
    const text = scriptToPlain(api.html(), section());
    if (!text.trim()) { status('다시 쓸 글이 없습니다.'); return; }
    const prompt = P.retonePrompt({ title: api.script().title, text, part: sectionName(), tones: state.tones, speech: state.speech, notes: state.notes });
    $('rtPrompt').value = prompt;
    $('rtPromptBox').hidden = false;
    try {
      await navigator.clipboard.writeText(prompt);
      status('요청문을 복사했습니다. Claude 앱에 붙여넣고 보내세요.');
    } catch {
      $('rtPromptBox').open = true;
      status('자동 복사가 안 됩니다. 아래 요청문을 모두 선택해 복사해 주세요.');
    }
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) { status('복사한 글이 없습니다.'); return; }
      if ($('rtResult').value.trim() && !confirm('칸에 있는 내용을 복사한 글로 바꿀까요?')) return;
      $('rtResult').value = text.replace(/^\s*```[a-z]*\n/i, '').replace(/\n```\s*$/, '');
      preview();
      status('붙여넣었습니다.');
    } catch { status('칸을 길게 눌러 직접 붙여넣어 주세요.'); }
  }

  // 결과를 원고로 만든다. 부분만 고쳤으면 나머지는 원본 그대로
  function build() {
    const r = preview();
    if (!r.scripts.length) { status('다시 쓴 글을 찾지 못했습니다. Claude의 답변 전체를 붙여넣어 주세요.'); return null; }
    if (!r.complete && !confirm('끝 표시가 없어 글이 잘렸을 수 있습니다. 그래도 사용할까요?')) return null;
    const body = r.scripts[0].html;
    return section() === null ? body : replaceSection(api.html(), section(), body);
  }

  $('rtScope').onchange = () => { $('rtResult').value = ''; $('rtPreview').textContent = ''; };
  $('rtSpeech').onchange = () => { state.speech = $('rtSpeech').value; keep(); };
  $('rtNotes').oninput = () => { state.notes = $('rtNotes').value; keep(); };
  $('rtCopy').onclick = copy;
  $('rtPaste').onclick = paste;
  $('rtResult').oninput = preview;
  $('rtClose').onclick = () => dialog.close();
  $('rtNew').onclick = async () => {
    const next = build();
    if (next === null) return;
    await api.create(`${api.script().title} (어투 수정)`, next);
    dialog.close();
    api.restart();
  };
  $('rtHere').onclick = () => {
    const next = build();
    if (next === null || !confirm('지금 원고를 새 어투의 글로 바꿉니다. 원본은 남지 않습니다. 계속할까요?')) return;
    api.replace(next);
    dialog.close();
    api.restart();
  };

  return {
    open() {
      api.pause();
      const marks = [...toElement(api.html()).querySelectorAll('.mk')].map((m) => m.textContent || '이름 없음');
      $('rtScope').replaceChildren(new Option('전체 원고', 'all'), ...marks.map((name, i) => new Option(`부분: ${name}`, String(i))));
      $('rtSpeech').value = state.speech = P.speechOf(state.speech);
      $('rtNotes').value = state.notes;
      $('rtResult').value = '';
      $('rtPreview').textContent = '';
      $('rtPromptBox').hidden = true;
      status('');
      renderTones();
      dialog.showModal();
    },
  };
}
