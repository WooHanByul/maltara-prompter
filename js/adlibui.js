// 촬영이 끝난 뒤 애드립을 확인하고 원고에 넣는 화면
import { analyze } from './adlib.js?v=11';
import { toElement, spokenText, insertAfterChars } from './doc.js?v=11';

const $ = (id) => document.getElementById(id);
const keyOf = (id) => `maltara-take-${id}`;
const read = (id) => { try { return JSON.parse(localStorage.getItem(keyOf(id))); } catch { return null; } };
const write = (id, take) => { try { localStorage.setItem(keyOf(id), JSON.stringify(take)); } catch { /* 저장 공간 부족: 이번 확인에만 쓴다 */ } };
const forget = (id) => { try { localStorage.removeItem(keyOf(id)); } catch { /* 무시 */ } };
const shorten = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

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
    const when = new Date(take.at).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
    $('adInfo').textContent = inserts.length
      ? `${when} 촬영에서 원고에 없는 말 ${inserts.length}곳을 찾았습니다. 넣을 것만 남기고, 글은 고쳐도 됩니다. 인식이 틀린 글자가 섞여 있을 수 있습니다.`
      : `${when} 촬영에서 원고에 없는 말을 찾지 못했습니다.`;
    $('adList').replaceChildren(...inserts.map((item) => {
      const check = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !item.retake });
      const box = Object.assign(document.createElement('textarea'), { value: item.text, rows: 2 });
      const where = document.createElement('div');
      where.className = 'dim';
      where.textContent = item.where ? `「${shorten(item.where, 40)}」 뒤에` : '원고 맨 앞에';
      const label = document.createElement('label');
      label.className = 'chk';
      label.append(check, item.retake ? '넣기 (원고를 다시 읽은 것으로 보여 기본은 안 넣음)' : item.short ? '넣기 (한 단어라 인식 오류일 수 있음)' : '넣기');
      const li = document.createElement('li');
      li.append(where, box, label);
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
  // 결과가 이상할 때 보내 주는 진단용: 들은 말과 구간 시작 위치, 찾은 결과
  $('adCopy').onclick = async () => {
    const s = api.script();
    const take = s && read(s.id);
    if (!take) return;
    const text = [
      '--- 애드립 진단 ---',
      `찾은 애드립 ${found.inserts.length}곳, 읽지 않은 부분 ${found.skipped.length}곳`,
      ...found.inserts.map((x, i) => `애드립${i + 1} (위치 ${x.after}${x.retake ? ', 다시읽음' : ''}): ${x.text}`),
      ...found.skipped.map((x, i) => `안읽음${i + 1} (위치 ${x.after}): ${x.text}`),
      '--- 들은 말(구간별) ---',
      ...take.segments.map((x, i) => `구간${i + 1} 시작위치 ${x.startPos}: ${x.text}`),
      '--- 원고(말하는 글) ---',
      spokenText(toElement(api.html())),
    ].join('\n');
    try { await navigator.clipboard.writeText(text); $('adStatus').textContent = '복사했습니다. 대화창에 붙여 넣어 주세요.'; }
    catch { $('adStatus').textContent = '복사하지 못했습니다.'; }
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
      if (found.inserts.length) dialog.showModal();
      else api.note('이번 촬영에서 원고에 없는 말은 찾지 못했습니다.');
    },
  };
}
