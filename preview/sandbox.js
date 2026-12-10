// Песочница (manifest.sandbox): без доступа к API расширения, inline-скрипты разрешены.
// Показывает присланный документ во вложенном iframe через srcdoc.
'use strict';
const view = document.getElementById('view');

const stripScripts = html => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script').forEach(s => s.remove());
  doc.querySelectorAll('*').forEach(el => {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
  });
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
};

window.addEventListener('message', e => {
  if (e.source !== parent || !e.data || e.data.type !== 'eg-render') return;
  view.srcdoc = e.data.scripts ? e.data.html : stripScripts(e.data.html);
});

// сообщаем родителю, что готовы принять документ
parent.postMessage({ type: 'eg-sandbox-ready' }, '*');
