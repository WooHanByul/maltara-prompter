// 촬영이 끝난 뒤 애드립을 확인하고 원고에 넣는 화면
import { analyze } from './adlib.js?v=27';
import { toElement, spokenText, insertAfterChars } from './doc.js?v=27';
import { applyDict, addEntry } from './dict.js?v=27';

const $ = (id) => document.getElementById(id);
const keyOf = (id) => `maltara-take-${id}`;
const read = (id) => { try { return JSON.parse(localStorage.getItem(keyOf(id))); } catch { return null; } };
const write = (id, take) => { try { localStorage.setItem(keyOf(id), JSON.stringify(take)); } catch { /* 저장 공간 부족: 이번 확인에만 쓴다 */ } };
const forget = (id) => { try { localStorage.removeItem(keyOf(id)); } catch { /* 무시 */ } };
const shorten = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

// 이 칸의 틀린 인식을 내 단어 사전에 바로 올리는 작은 양식
function dictForm(item, box) {
  const wrap = document.createElement('div');
  const open = Object.assign(document.createElement('button'), { textContent: '📖 사전에 추가', className: 'small' });
  const form = document.createElement('div');
  form.className = 'dictform';
  form.hidden = true;
  const from = Object.assign(document.createElement('input'), { placeholder: '틀리게 들은 말 (비워도 됩니다)', ariaLabel: '틀리게 들은 말' });
  const to = Object.assign(document.createElement('input'), { placeholder: '바른 말', ariaLabel: '바른 말' });
  const hint = Object.assign(document.createElement('p'), { className: 'dim', textContent: '틀리게 들은 말은 비워 둬도 됩니다. 바른 말만 등록하면 비슷하게 틀리게 들린 말을 그 말로 고쳐 줍니다. 틀린 말을 적을 땐 바뀐 부분만 남기고 줄일수록 다른 곳에서도 고쳐 줍니다.' });
  const row = document.createElement('div');
  row.className = 'row';
  const ok = Object.assign(document.createElement('button'), { textContent: '사전에 추가', className: 'primary' });
  const cancel = Object.assign(document.createElement('button'), { textContent: '닫기' });
  const msg = Object.assign(document.createElement('p'), { className: 'warn', role: 'status' });
  row.append(ok, cancel);
  form.append(from, to, hint, row, msg);
  open.onclick = () => {
    from.value = item.raw; // 인식된 그대로 (사전은 이 모양을 찾아 바꾼다)
    to.value = box.value; // 지금 고친 글
    msg.textContent = '';
    form.hidden = !form.hidden;
  };
  cancel.onclick = () => { form.hidden = true; };
  ok.onclick = () => {
    const r = addEntry(from.value, to.value);
    msg.textContent = r.message;
    if (r.ok) setTimeout(() => { form.hidden = true; }, 1200);
  };
  wrap.append(open, form);
  return wrap;
}

// api: { script(), html(), create(title, html), replace(html), shot() }
export function initAdlib(api) {
  const dialog = $('adlibDlg');
  let found = null, armed = false;
  const disarm = () => { armed = false; $('adHere').textContent = '지금 원고에 바로 넣기'; };

  const refresh = () => {
    const s = api.script();
    const take = s && read(s.id);
    $('adlibBtn').disabled = !take;
    $('adlibBtn').title = take ? '마지막 촬영에서 들은 말을 원고와 견줍니다' : '촬영하면 활성화됩니다';
  };

  function render(take) {
    found = analyze(spokenText(toElement(api.html())), take.segments);
    const { inserts, skipped } = found;
    for (const item of inserts) { item.raw = item.text; item.text = applyDict(item.text); } // 내 단어 사전은 찾은 뒤에 바꿔 보여 준다(원래 들은 말은 raw)
    const when = new Date(take.at).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
    const parts = [];
    if (inserts.length) parts.push(`원고에 없는 말 ${inserts.length}곳`);
    if (skipped.length) parts.push(`읽지 않고 넘어간 부분 ${skipped.length}곳`);
    $('adInfo').textContent = parts.length
      ? `${when} 촬영에서 ${parts.join('과 ')}을 찾았습니다. 넣거나 뺄 것만 남기고, 글은 고쳐도 됩니다. 인식이 틀린 글자가 섞여 있을 수 있습니다.`
      : `${when} 촬영에서 원고에 없는 말도, 읽지 않은 부분도 찾지 못했습니다. 아래 "들은 말"에서 인식된 내용을 볼 수 있습니다.`;
    $('adHeard').textContent = take.segments.map((x, i) => `${i + 1}) ${x.text}`).join('\n\n');
    $('adList').replaceChildren(...inserts.map((item) => {
      const check = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !item.retake });
      const box = Object.assign(document.createElement('textarea'), { value: item.text, rows: 2 });
      box.oninput = () => { check.checked = true; }; // 글을 고쳤다면 넣겠다는 뜻이다 (체크가 꺼져 있어 반영 안 되는 일 방지)
      const where = document.createElement('div');
      where.className = 'ctx';
      const ctx = (cls, label, text) => {
        const p = document.createElement('div');
        p.className = cls;
        p.textContent = `${label} ${text}`;
        return p;
      };
      const tail = (t, n) => (t.length > n ? `…${t.slice(-n)}` : t);
      where.append(
        ctx('dim', '앞 문장:', item.before ? `「${tail(item.before, 50)}」` : '(원고 맨 앞)'),
        ctx('dim', item.mid ? '뒷 문장 (같은 줄):' : '뒷 문장:', item.next ? `「${shorten(item.next, 50)}」` : '(원고 끝)'),
      );
      const label = document.createElement('label');
      label.className = 'chk';
      label.append(check, item.retake ? '넣기 (원고를 다시 읽은 것으로 보여 기본은 안 넣음)' : item.short ? '넣기 (한 단어라 인식 오류일 수 있음)' : '넣기');
      const li = document.createElement('li');
      li.append(where, box, label, dictForm(item, box));
      li.get = () => (check.checked && box.value.trim() ? { after: item.after, text: box.value.trim() } : null);
      return li;
    }));
    $('adSkipBox').hidden = !skipped.length;
    $('adSkip').replaceChildren(...skipped.map((s) => {
      const check = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true });
      const text = document.createElement('div');
      text.textContent = shorten(s.text, 160);
      const label = document.createElement('label');
      label.className = 'chk';
      label.append(check, '원고에서 빼기');
      const li = document.createElement('li');
      li.append(text, label);
      li.get = () => (check.checked ? { from: s.after, to: s.to } : null);
      return li;
    }));
    $('adSkipBox').firstElementChild.textContent = `읽지 않고 넘어간 부분 ${skipped.length}곳`;
    $('adNew').disabled = $('adHere').disabled = !inserts.length && !skipped.length;
    $('adStatus').textContent = '';
    disarm();
  }

  const chosen = () => [...$('adList').children].map((li) => li.get()).filter(Boolean);
  const cuts = () => [...$('adSkip').children].map((li) => li.get()).filter(Boolean);

  $('adlibBtn').onclick = () => {
    const s = api.script();
    const take = s && read(s.id);
    if (!take) return;
    render(take);
    dialog.showModal();
  };
  $('adClose').onclick = () => dialog.close();
  $('adDict').onclick = () => $('dictBtn').click();
  // 결과가 이상할 때 보내 주는 진단용: 들은 말과 구간 시작 위치, 찾은 결과
  $('adCopy').onclick = async () => {
    const status = $('adStatus');
    let text;
    try {
      const s = api.script();
      const take = s && read(s.id);
      if (!take) { status.textContent = '저장된 촬영 기록이 없습니다. 촬영을 마친 직후에만 볼 수 있습니다.'; return; }
      text = [
        '--- 애드립 진단 ---',
        `찾은 애드립 ${found.inserts.length}곳, 읽지 않은 부분 ${found.skipped.length}곳`,
        ...found.inserts.map((x, i) => `애드립${i + 1} (위치 ${x.after}${x.retake ? ', 다시읽음' : ''}) 앞「${x.before}」 뒤「${x.next}」: ${x.raw ?? x.text}`),
        ...found.skipped.map((x, i) => `안읽음${i + 1} (위치 ${x.after}): ${x.text}`),
        '--- 들은 말(구간별) ---',
        ...take.segments.map((x, i) => `구간${i + 1} 시작위치 ${x.startPos}: ${x.text}`),
        '--- 원고(말하는 글) ---',
        spokenText(toElement(api.html())),
      ].join('\n');
    } catch (e) { status.textContent = `진단 글을 만들지 못했습니다: ${e?.message || e}`; return; }
    // 1) 최신 방식 2) 옛 방식 3) 글상자에 보여 주고 직접 복사하게 한다 (아이패드에서 앞의 둘이 막히는 일이 있다)
    let done = false;
    try { await navigator.clipboard.writeText(text); done = true; } catch { /* 다음 방법 */ }
    const box = $('adCopyBox') || Object.assign(document.createElement('textarea'), { id: 'adCopyBox', readOnly: true, rows: 6 });
    box.value = text;
    if (!box.isConnected) status.after(box);
    box.hidden = false;
    box.focus();
    box.select();
    box.setSelectionRange(0, text.length);
    if (!done) { try { done = document.execCommand('copy'); } catch { /* 직접 복사 */ } }
    // 글상자는 늘 남겨 둔다: 다른 것을 복사해서 덮어썼거나 붙여넣기가 안 될 때 여기서 다시 복사할 수 있다
    status.textContent = done
      ? `복사했습니다(${text.length.toLocaleString('ko-KR')}자). 붙여 넣기가 안 되면 아래 글상자를 길게 눌러 "복사"를 고르세요. 다른 것을 복사했다면 이 단추를 다시 누르세요.`
      : '자동 복사가 막혀 있어 아래 글을 선택해 두었습니다. 글상자를 길게 눌러 "복사"를 고르세요.';
  };
  $('adNew').onclick = async () => {
    const items = chosen(), cut = cuts();
    if (!items.length && !cut.length) { $('adStatus').textContent = '넣을 애드립이나 뺄 부분을 선택해 주세요.'; return; }
    const title = `${api.script().title} (촬영본)`;
    await api.create(title, insertAfterChars(api.html(), items, cut));
    dialog.close();
    api.note(`'${title}' 원고로 저장했습니다. 원본은 그대로 남아 있습니다.`);
  };
  $('adHere').onclick = () => {
    const items = chosen(), cut = cuts();
    if (!items.length && !cut.length) { $('adStatus').textContent = '넣을 애드립이나 뺄 부분을 선택해 주세요.'; return; }
    // 아이패드에서 기본 확인 창이 막히는 일이 있어, 창 안에서 한 번 더 눌러 확인한다
    if (!armed) {
      armed = true;
      $('adHere').textContent = '한 번 더 누르면 원본에 직접 넣습니다';
      $('adStatus').textContent = '원본은 남지 않습니다. 원본을 두려면 "새 원고로 저장"을 누르세요.';
      return;
    }
    api.replace(insertAfterChars(api.html(), items, cut));
    api.note(`애드립 ${items.length}곳을 넣고 ${cut.length}곳을 뺐습니다. (파란 배경 글자가 넣은 말)`);
    forget(api.script().id);
    dialog.close();
    refresh();
  };

  return {
    refresh,
    // 촬영 화면을 닫을 때: 들은 말을 저장하고, 애드립이 있으면 확인 화면을 연다
    afterShoot(segments) {
      const s = api.script();
      if (!s || !segments.length) { refresh(); return; }
      const take = { at: Date.now(), segments };
      write(s.id, take);
      refresh();
      render(take);
      if (found.inserts.length || found.skipped.length) dialog.showModal();
      else api.note('이번 촬영에서 원고에 없는 말이나 읽지 않은 부분은 찾지 못했습니다. (애드립 확인 단추에서 들은 말을 볼 수 있습니다)');
    },
  };
}
