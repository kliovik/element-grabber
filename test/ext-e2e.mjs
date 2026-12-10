// E2E внутри загруженного расширения: SW инжектит content-скрипты в fixture,
// выделяет #cards, извлекает JS через chrome.debugger и собирает документ.
const port = process.env.CDP_PORT || 9335;
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const sw = list.find(t => t.type === 'service_worker' && t.url.endsWith('/background.js'));
if (!sw) throw new Error('extension SW not found: ' + JSON.stringify(list.map(t => t.url)));
const ws = new WebSocket(sw.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
const res = await new Promise(resolve => {
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id === 1) resolve(m); });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, expression: `(async () => {
    const [tab] = await chrome.tabs.query({ url: 'http://localhost/*' });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async () => {
      const EG = globalThis.__EG__;
      EG.picker.stop();
      EG.setSelections([document.getElementById('cards')]);
      try {
        await EG.exporter.extractJs(true);
        const r = await EG.exporter.run({ cssMode: 'rules', context: true, inherit: true, pretty: true });
        return { stats: r.stats, warnings: r.warnings, js: r.js, panel: !!EG.ui.shadow.querySelector('.eg-panel') };
      } catch (e) { return { error: e.message }; }
    } });
    return result;
  })()` } }));
});
console.log(JSON.stringify(res.result?.result?.value ?? res, null, 1));
ws.close();
