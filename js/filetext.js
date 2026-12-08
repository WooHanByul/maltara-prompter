// Word(.docx)·한글(.hwpx) 파일에서 글자만 꺼낸다. 두 형식 모두 압축 묶음(zip) 안의 XML이다.
// 프로그램을 따로 넣지 않고, 브라우저에 들어 있는 압축 해제 기능(DecompressionStream)을 쓴다.

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

export function zipEntries(bytes) {
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(bytes, i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('압축 파일 형식이 아닙니다.');
  const count = u16(bytes, end + 10);
  let p = u32(bytes, end + 16);
  const list = [];
  for (let n = 0; n < count && u32(bytes, p) === 0x02014b50; n++) {
    const nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), commentLen = u16(bytes, p + 32);
    list.push({
      name: new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)),
      method: u16(bytes, p + 10),
      size: u32(bytes, p + 20),
      offset: u32(bytes, p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return list;
}

export async function zipRead(bytes, entry) {
  const o = entry.offset;
  if (u32(bytes, o) !== 0x04034b50) throw new Error('압축 파일이 손상되었습니다.');
  const start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
  const raw = bytes.subarray(start, start + entry.size);
  if (entry.method === 0) return new TextDecoder().decode(raw);
  if (entry.method !== 8) throw new Error('지원하지 않는 압축 방식입니다.');
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  if (e[0] === '#') {
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});

// 문단 사이는 줄바꿈 하나, 빈 줄은 연속 둘까지만 남긴다
function tidy(paragraphs) {
  const text = paragraphs.map((p) => p.replace(/[ \t]+$/g, '')).join('\n');
  return text.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '');
}

export function docxText(xml) {
  const paragraphs = [];
  for (const para of xml.replace(/<w:p\s*\/>/g, "<w:p></w:p>").split(/<\/w:p>/)) {
    let line = '';
    const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:br\s[^>]*\/>|<w:cr\s*\/>/g;
    let m;
    while ((m = re.exec(para))) {
      if (m[1] !== undefined) line += unescapeXml(m[1]);
      else if (m[0].startsWith('<w:tab')) line += '\t';
      else line += '\n';
    }
    if (/<w:p[\s>]/.test(para) || line) paragraphs.push(line);
  }
  return tidy(paragraphs);
}

export function hwpxText(xml) {
  const paragraphs = [];
  let line = '';
  const re = /<\/hp:p>|<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[1] === undefined) { paragraphs.push(line); line = ''; continue; }
    line += unescapeXml(m[1]
      .replace(/<hp:lineBreak\s*\/>/g, '\n')
      .replace(/<hp:tab\b[^>]*\/>/g, '\t')
      .replace(/<[^>]+>/g, ''));
  }
  if (line) paragraphs.push(line);
  return tidy(paragraphs);
}

// 파일 → { title, text }. 지원하지 않는 형식이면 이유를 담은 오류를 낸다.
export async function fileText(file) {
  const name = file.name || '';
  const ext = (name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  const title = name.replace(/\.[^.]+$/, '') || '불러온 글';
  if (ext === 'txt') return { title, text: await file.text() };
  if (ext === 'doc') throw new Error('옛 Word 파일(.doc)은 읽지 못합니다. Word에서 .docx로 저장해 주세요.');
  if (ext === 'hwp') throw new Error('한글 옛 형식(.hwp)은 읽지 못합니다. 한글에서 "다른 이름으로 저장"에서 .hwpx 또는 텍스트로 저장해 주세요.');
  if (ext === 'pdf') throw new Error('PDF는 아직 읽지 못합니다. 글을 복사해 붙여 넣어 주세요.');
  if (ext !== 'docx' && ext !== 'hwpx') throw new Error('Word(.docx)와 한글(.hwpx), 텍스트(.txt) 파일만 읽을 수 있습니다.');
  if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 파일 압축을 풀 수 없습니다. 글을 복사해 붙여 넣어 주세요.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let entries;
  try { entries = zipEntries(bytes); } catch { throw new Error('파일을 읽지 못했습니다. 암호가 걸렸거나 손상된 파일일 수 있습니다.'); }
  let text;
  if (ext === 'docx') {
    const doc = entries.find((e) => e.name === 'word/document.xml');
    if (!doc) throw new Error('Word 문서 안에서 본문을 찾지 못했습니다.');
    text = docxText(await zipRead(bytes, doc));
  } else {
    const sections = entries
      .filter((e) => /^Contents\/section\d+\.xml$/i.test(e.name))
      .sort((a, b) => parseInt(a.name.match(/\d+/)[0], 10) - parseInt(b.name.match(/\d+/)[0], 10));
    if (!sections.length) throw new Error('한글 문서 안에서 본문을 찾지 못했습니다. 암호가 걸린 문서일 수 있습니다.');
    const parts = [];
    for (const s of sections) parts.push(hwpxText(await zipRead(bytes, s)));
    text = parts.filter(Boolean).join('\n');
  }
  if (!text.trim()) throw new Error('문서에서 읽을 글이 없습니다.');
  return { title, text };
}
