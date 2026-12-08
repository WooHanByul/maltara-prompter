// 오프라인 저장: 앱 파일을 기기에 담아 두어 인터넷이 없어도 앱이 열린다.
// 파일 주소마다 ?v=번호가 붙어 있어, 번호가 바뀌면 새 저장소를 만들고 옛 것은 지운다.
const V = new URL(self.location.href).searchParams.get('v') || '0';
const CACHE = `maltara-${V}`;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', `style.css?v=${V}`, `lion-logo.jpg?v=${V}`, `icon-180.png?v=${V}`, `icon-192.png?v=${V}`,
  ...['adlib', 'adlibui', 'assistant', 'core', 'db', 'dict', 'doc', 'filetext', 'main', 'net', 'prompter', 'prompts', 'retone', 'settings', 'voice'].map((n) => `js/${n}.js?v=${V}`),
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('maltara-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // 다른 사이트(음성 인식 등)는 건드리지 않는다
  if (url.searchParams.has('ping')) return; // 연결 확인은 늘 실제 네트워크로
  if (url.searchParams.has('v')) { // 번호가 붙은 파일은 바뀌지 않으니 저장된 것을 먼저 쓴다
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  // 첫 화면(index.html)은 인터넷이 되면 새것을, 안 되면 저장된 것을 쓴다
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => { // 브라우저가 들고 있는 옛 첫 화면 대신 늘 새것인지 확인한다
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))));
});
