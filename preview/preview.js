// Страница превью: берёт HTML из chrome.storage.session и отдаёт его песочнице (sandbox.html).
'use strict';
const id = new URLSearchParams(location.search).get('id');
const key = `preview:${id}`;
const frame = document.getElementById('frame');
const scripts = document.getElementById('scripts');
const width = document.getElementById('width');
const info = document.getElementById('info');
let html = null;
let sandboxReady = false;

const post = () => {
  if (html == null || !sandboxReady) return;
  frame.contentWindow.postMessage({ type: 'eg-render', html, scripts: scripts.checked }, '*');
};

// песочница сама сообщает о готовности — не зависим от порядка load/storage
window.addEventListener('message', e => {
  if (e.source === frame.contentWindow && e.data && e.data.type === 'eg-sandbox-ready') {
    sandboxReady = true;
    post();
  }
});

// запасной путь, если сообщение о готовности пришло раньше подписки
frame.addEventListener('load', () => {
  sandboxReady = true;
  post();
});

chrome.storage.session.get(key).then(data => {
  html = data[key] || '<p style="font:14px sans-serif;padding:20px">Превью устарело — нажмите «Превью» в панели ещё раз.</p>';
  info.textContent = `${(html.length / 1024).toFixed(1)} KB`;
  post();
});

scripts.addEventListener('change', post);
width.addEventListener('change', () => {
  frame.style.width = width.value;
});
document.getElementById('download').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html || ''], { type: 'text/html' }));
  a.download = 'fragment.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
