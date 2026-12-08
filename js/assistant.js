// 원고 도우미 화면: 자료 → 설정 → 구성안 → 원고
import * as P from './prompts.js?v=25';
import { settings } from './settings.js?v=25';
import { countChars, formatTime } from './core.js?v=25';
import { toElement, spokenText } from './doc.js?v=25';
import { fileText } from './filetext.js?v=25';

const $ = (id) => document.getElementById(id);
const EMPTY = () => ({ sources: [], memo: '', links: '', outline: '', notes: '', result: '' });
const FIELDS = { aMemo: 'memo', aLinks: 'links', aOutline: 'outline', aNotes: 'notes', aResult: 'result' };

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { status('이 기기에 임시 저장할 수 없습니다. 자료가 너무 많으면 줄여 주세요.'); return false; }
}

let project = { ...EMPTY(), ...read('maltara-project', {}) };
let options = { ...structuredClone(P.DEFAULT_OPTIONS), ...read('maltara-options', {}) };
let presets = read('maltara-presets', {});
let blog = read('maltara-blog', '');

// 아이패드에서 Claude 앱을 다녀오면 페이지가 다시 열릴 수 있어 입력할 때마다 저장
const keep = () => write('maltara-project', project);
const keepOptions = () => write('maltara-options', options);
function status(text) { $('aStatus').textContent = text; }

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// ── 자료 ──
function renderSources() {
  $('aSources').replaceChildren(...project.sources.map((s, i) => {
    const remove = el('button', { type: 'button', textContent: '빼기' });
    remove.onclick = () => { project.sources.splice(i, 1); keep(); renderSources(); };
    const detail = el('details', {},
      el('summary', { textContent: `${s.title} (${countChars(s.text).toLocaleString()}자)` }),
      el('pre', { textContent: s.text }));
    return el('li', {}, detail, remove);
  }));
  const total = project.sources.reduce((a, s) => a + countChars(s.text), 0);
  $('aTotal').textContent = total ? `자료 ${total.toLocaleString()}자 · 그대로 읽으면 약 ${formatTime((total / settings.cpm) * 60)}` : '';
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const htmlText = (html) => {
  // 별도 문서로 해석해 본문 속 스크립트가 실행되지 않게 한다
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  body.querySelectorAll('script,style,noscript,iframe').forEach((n) => n.remove());
  body.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,tr,br,blockquote,figcaption').forEach((n) => n.append('\n'));
  body.querySelectorAll('td,th').forEach((n) => n.append(' '));
  return body.textContent.replace(/ /g, ' ').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};

function addSource(source) {
  if (source.url && project.sources.some((s) => s.url === source.url)) { status('이미 넣은 글입니다.'); return; }
  project.sources.push(source);
  keep();
  renderSources();
  status(`'${source.title}' 자료를 넣었습니다.`);
}

function addPost(post) {
  addSource({ title: htmlText(post.title.rendered) || '블로그 글', url: post.link, text: htmlText(post.content.rendered) });
}

async function importLink() {
  const link = $('aUrl').value.trim();
  const urls = P.postApiUrls(link);
  if (!urls.length) { status('글 주소를 https:// 부터 넣어 주세요.'); return; }
  status('글을 가져오는 중…');
  $('aUrlBtn').disabled = true;
  try {
    for (const url of urls) {
      let list;
      try { list = await getJson(url); } catch { continue; }
      if (Array.isArray(list) && list.length && htmlText(list[0].content?.rendered || '')) {
        addPost(list[0]);
        $('aUrl').value = '';
        if (!blog) { blog = new URL(link).host; $('aBlog').value = blog; write('maltara-blog', blog); }
        return;
      }
    }
    status('본문을 가져오지 못했습니다. 아래 "참고 링크"에 넣거나 글을 복사해 붙여넣어 주세요.');
  } finally { $('aUrlBtn').disabled = false; }
}

async function searchBlog() {
  const host = P.blogHost($('aBlog').value);
  if (!host) { status('블로그 주소를 입력해 주세요.'); return; }
  blog = host;
  write('maltara-blog', blog);
  status('검색 중…');
  const q = $('aQuery').value.trim();
  const query = `per_page=20&_fields=title,link,date,id${q ? `&search=${encodeURIComponent(q)}` : ''}`;
  for (const base of P.apiBases(host)) {
    let list;
    try { list = await getJson(`${base}/posts?${query}`); } catch { continue; }
    if (!Array.isArray(list)) continue;
    $('aFound').replaceChildren(...list.map((p) => {
      const b = el('button', { type: 'button', textContent: `${p.date.slice(0, 10)}  ${htmlText(p.title.rendered)}` });
      b.onclick = async () => {
        status('글을 가져오는 중…');
        try { addPost(await getJson(`${base}/posts/${p.id}?_fields=title,link,content`)); }
        catch { status('글을 가져오지 못했습니다. 다시 눌러 주세요.'); }
      };
      return el('li', {}, b);
    }));
    status(list.length ? `${list.length}개를 찾았습니다. 누르면 자료에 넣습니다.` : '찾는 글이 없습니다.');
    return;
  }
  status('블로그 목록을 가져오지 못했습니다. 워드프레스 주소인지 확인해 주세요.');
}

// ── 설정 ──
function levelGrid(id, names, key) {
  $(id).replaceChildren(...names.map((name) => {
    const select = el('select', {}, ...[[0, '없음'], [25, '살짝 25'], [50, '보통 50'], [75, '강하게 75'], [100, '아주 100']].map(([v, t]) => new Option(t, v)));
    select.value = options[key][name] || 0;
    const label = el('label', { className: select.value > 0 ? 'on' : '' }, name, select);
    select.onchange = () => {
      options[key][name] = Number(select.value);
      label.className = options[key][name] ? 'on' : '';
      keepOptions();
      warnTones();
    };
    return label;
  }));
}
function checks(id, names, key) {
  $(id).replaceChildren(...names.map((name) => {
    const box = el('input', { type: 'checkbox', checked: options[key].includes(name) });
    box.onchange = () => {
      options[key] = names.filter((n) => (n === name ? box.checked : options[key].includes(n)));
      keepOptions();
    };
    return el('label', { className: 'chk' }, box, name);
  }));
}
function warnTones() {
  const t = options.tones;
  const notes = [];
  if (Object.values(t).filter((v) => v > 0).length > 4) notes.push('말투는 3~4개일 때 특징이 잘 살아납니다.');
  if (t['위트있게'] >= 75 && t['진지하게'] >= 75) notes.push('"위트있게"와 "진지하게"가 모두 강합니다.');
  if (t['간결하게'] >= 75 && t['이야기하듯'] >= 75) notes.push('"간결하게"와 "이야기하듯"이 모두 강합니다.');
  $('aWarn').textContent = notes.join(' ');
}

const SIMPLE = { aMinutes: ['minutes', Number], aParts: ['parts', String], aSpeech: ['speech', String], aOpening: ['opening', String], aIntro: ['introSeconds', Number], aVerify: ['verify', String], aAudienceMemo: ['audienceMemo', String], aSuggest: ['suggest'], aReadAloud: ['readAloud'] };

function renderOptions() {
  options.speech = P.speechOf(options.speech);
  for (const [id, [key]] of Object.entries(SIMPLE)) {
    const input = $(id);
    if (input.type === 'checkbox') input.checked = options[key]; else input.value = options[key];
  }
  levelGrid('aTones', P.TONES, 'tones');
  levelGrid('aIntroTones', P.INTRO_TONES, 'introTones');
  checks('aAudiences', P.AUDIENCES, 'audiences');
  checks('aEndings', P.ENDINGS, 'endings');
  warnTones();
  $('aPreset').replaceChildren(new Option('저장한 설정 불러오기…', ''), ...Object.keys(presets).map((n) => new Option(n, n)));
}

// ── 요청문 복사와 붙여넣기 ──
async function copyPrompt(text) {
  $('aPrompt').value = text;
  $('aPromptBox').hidden = false;
  try {
    await navigator.clipboard.writeText(text);
    status('요청문을 복사했습니다. Claude 앱에 붙여넣고 보내세요.');
  } catch {
    $('aPromptBox').open = true;
    status('자동 복사가 안 됩니다. 아래 요청문을 모두 선택해 복사해 주세요.');
  }
}
const hasMaterial = () => project.sources.length || project.memo.trim() || project.links.trim();

async function pasteInto(id) {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) { status('복사한 글이 없습니다.'); return; }
    if ($(id).value.trim() && !confirm('칸에 있는 내용을 복사한 글로 바꿀까요?')) return;
    $(id).value = text.replace(/^\s*```[a-z]*\n/i, '').replace(/\n```\s*$/, '');
    $(id).dispatchEvent(new Event('input'));
    status('붙여넣었습니다.');
  } catch { status('칸을 길게 눌러 직접 붙여넣어 주세요.'); }
}

function preview() {
  const r = P.parseResult(project.result, project.sources[0]?.title || '새 원고');
  $('aMemoOut').textContent = r.memo;
  $('aMemoBox').hidden = !r.memo;
  $('aPreview').textContent = r.scripts.map((s, i) => {
    const chars = countChars(spokenText(toElement(s.html)));
    return `${i + 1}. ${s.title} — ${chars.toLocaleString()}자, 약 ${formatTime((chars / settings.cpm) * 60)}`;
  }).join('\n') + (r.scripts.length && !r.complete ? '\n⚠ 끝 표시가 없습니다. 답변이 잘렸거나 일부만 복사했는지 확인하세요.' : '');
  return r;
}

export function initAssistant({ createScripts }) {
  const dialog = $('assistDlg');
  $('aOpening').replaceChildren(...P.OPENINGS.map((o) => new Option(o, o)));
  $('aIntro').replaceChildren(...[10, 20, 30, 45, 60, 90, 120].map((s) => new Option(P.secondsLabel(s), s)));
  $('aVerify').replaceChildren(...Object.entries(P.VERIFY).map(([v, [label]]) => new Option(label, v)));

  for (const [id, [key, type]] of Object.entries(SIMPLE)) {
    $(id).addEventListener('input', () => {
      options[key] = type ? type($(id).value) : $(id).checked;
      keepOptions();
    });
  }
  for (const [id, key] of Object.entries(FIELDS)) {
    $(id).addEventListener('input', () => { project[key] = $(id).value; keep(); if (key === 'result') preview(); });
  }

  const render = () => {
    for (const [id, key] of Object.entries(FIELDS)) $(id).value = project[key];
    $('aBlog').value = blog;
    $('aFound').replaceChildren();
    $('aPromptBox').hidden = true;
    renderSources();
    renderOptions();
    preview();
  };

  $('assistBtn').onclick = () => { render(); status(''); dialog.showModal(); };
  $('aClose').onclick = () => dialog.close();
  $('aReset').onclick = () => {
    if (!confirm('자료, 구성안, 붙여넣은 원고를 비우고 새로 시작할까요? 저장한 원고는 남습니다.')) return;
    project = EMPTY();
    keep();
    render();
  };
  $('aUrlBtn').onclick = importLink;
  $('aUrl').onkeydown = (e) => { if (e.key === 'Enter') importLink(); };
  $('aSearchBtn').onclick = searchBlog;
  $('aQuery').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) searchBlog(); };
  $('aFileBtn').onclick = () => $('aFile').click();
  $('aFile').onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    for (const file of files) {
      try {
        const { title, text } = await fileText(file);
        addSource({ title, url: '', text });
      } catch (err) { status(`${file.name}: ${err.message}`); }
    }
  };
  $('aTextBtn').onclick = () => {
    const text = $('aText').value.trim();
    if (!text) { status('붙여넣은 글이 없습니다.'); return; }
    addSource({ title: text.split('\n')[0].slice(0, 40), url: '', text });
    $('aText').value = '';
  };

  $('aPreset').onchange = () => {
    const found = presets[$('aPreset').value];
    if (!found) return;
    const name = $('aPreset').value;
    options = { ...structuredClone(P.DEFAULT_OPTIONS), ...structuredClone(found) };
    keepOptions();
    renderOptions();
    $('aPreset').value = name;
    status(`'${name}' 설정을 불러왔습니다.`);
  };
  $('aPresetSave').onclick = () => {
    const name = prompt('설정 이름', $('aPreset').value || '교회 음향 강의')?.trim();
    if (!name) return;
    presets[name] = structuredClone(options);
    write('maltara-presets', presets);
    renderOptions();
    $('aPreset').value = name;
  };
  $('aPresetDel').onclick = () => {
    const name = $('aPreset').value;
    if (!name || !confirm(`'${name}' 설정을 지울까요?`)) return;
    delete presets[name];
    write('maltara-presets', presets);
    renderOptions();
  };

  $('aOutlineCopy').onclick = () => {
    if (!hasMaterial()) { status('먼저 1단계에 자료나 메모를 넣어 주세요.'); return; }
    copyPrompt(P.outlinePrompt(project, options, settings.cpm));
  };
  $('aScriptCopy').onclick = () => {
    if (!project.outline.trim()) { status('먼저 구성안을 붙여넣거나 직접 적어 주세요.'); return; }
    copyPrompt(P.scriptPrompt(project, options, settings.cpm));
  };
  $('aOutlinePaste').onclick = () => pasteInto('aOutline');
  $('aResultPaste').onclick = () => pasteInto('aResult');
  $('aSave').onclick = async () => {
    const r = preview();
    if (!r.scripts.length) { status('원고를 찾지 못했습니다. Claude의 답변 전체를 붙여넣어 주세요.'); return; }
    if (!r.complete && !confirm('끝 표시가 없어 원고가 잘렸을 수 있습니다. 그래도 저장할까요?')) return;
    $('aSave').disabled = true;
    try {
      await createScripts(r.scripts);
      dialog.close();
    } catch (e) { status(`저장 실패: ${e?.message || e}`); }
    finally { $('aSave').disabled = false; }
  };
}
