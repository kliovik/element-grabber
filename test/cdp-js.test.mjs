// Интеграционная проверка extractJs из background.js на реальном Chrome через CDP.
// Запуск: google-chrome --headless=new --remote-debugging-port=9333 http://localhost:8765/test/fixture.html
//         node test/cdp-js.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const port = process.env.CDP_PORT || 9333;
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(t => t.type === 'page' && t.url.includes('fixture.html'));
if (!page) throw new Error('fixture tab not found');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
const eventListeners = new Set();
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  } else if (msg.method) {
    eventListeners.forEach(fn => fn({ tabId: 1 }, msg.method, msg.params));
  }
});
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

let onMessage;
const chrome = {
  action: { onClicked: { addListener() {} } },
  runtime: { onMessage: { addListener: fn => (onMessage = fn) } },
  debugger: {
    attach: async () => {},
    detach: async () => {},
    sendCommand: (target, method, params) => cdp(method, params),
    onEvent: { addListener: fn => eventListeners.add(fn), removeListener: fn => eventListeners.delete(fn) },
  },
};
vm.runInNewContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), { chrome, console, fetch });

// метки, как их ставит content-скрипт
await cdp('Runtime.evaluate', {
  expression: `[...document.querySelectorAll('#cards, #cards *')].forEach((el, i) => el.setAttribute('data-eg-js', i)); 1`,
});
const resp = await new Promise(resolve => onMessage({ type: 'extractJs', includeGlobal: true }, { tab: { id: 1 } }, resolve));
if (!resp.ok) throw new Error(resp.error);
const { elements, global } = resp.result;
fs.writeFileSync(new URL('./out/js-result.json', import.meta.url), JSON.stringify(resp.result));
const withHandlers = elements.filter(e => e.listeners.length || e.framework.length);
console.log(JSON.stringify({ withHandlers, global }, null, 1).slice(0, 4000));

const all = withHandlers.flatMap(e => e.listeners.map(l => `${l.type}:${l.source.slice(0, 30)}`));
const fw = withHandlers.flatMap(e => e.framework.map(f => `${f.kind}:${f.type}`));
const check = (cond, name) => console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`);
check(all.some(s => s.startsWith('click:function onBuy')), 'addEventListener click onBuy');
check(all.filter(s => s.startsWith('mouseenter:e =>')).length === 2, 'shared mouseenter on 2 cards');
check(all.some(s => s.startsWith('click:function onclick(event)')), 'inline onclick listed');
check(fw.includes('jQuery:change.qty'), 'jQuery handler');
check(global.some(g => g.target === 'document' && g.listeners.some(l => l.source.includes('js-buy'))), 'delegated document click');
check(withHandlers.every(e => e.listeners.every(l => !l.source || l.url)), 'listeners have script url');
ws.close();
