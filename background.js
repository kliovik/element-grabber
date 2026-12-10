/*
 * Service worker расширения:
 *  - по клику на иконку инжектит content-скрипты (или показывает/скрывает панель);
 *  - скачивает кросс-доменные CSS-файлы (страница не может прочитать их cssRules);
 *  - извлекает JS-обработчики событий через chrome.debugger (CDP);
 *  - открывает превью и скачивает результат.
 */
'use strict';

const CONTENT_FILES = [
  'lib/pure.js',
  'content/state.js',
  'content/panel-styles.js',
  'content/picker.js',
  'content/tree.js',
  'content/extract-html.js',
  'content/extract-css.js',
  'content/export.js',
  'content/panel.js',
];

chrome.action.onClicked.addListener(async tab => {
  const target = { tabId: tab.id };
  try {
    const [{ result: loaded }] = await chrome.scripting.executeScript({
      target,
      func: () => Boolean(globalThis.__EG__ && globalThis.__EG__.ready),
    });
    if (loaded) {
      await chrome.scripting.executeScript({ target, func: () => globalThis.__EG__.panel.toggle() });
    } else {
      await chrome.scripting.executeScript({ target, files: CONTENT_FILES });
    }
  } catch (e) {
    console.warn('Element Grabber: cannot inject into this page:', e.message);
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#c0392b' });
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    await chrome.action.setTitle({ tabId: tab.id, title: `Element Grabber: страница недоступна (${e.message})` });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handlers = {
    fetchCss: () => fetchCss(msg.url),
    extractJs: () => extractJs(sender.tab.id, Boolean(msg.includeGlobal)),
    openPreview: () => openPreview(msg.html, sender.tab),
    download: () => download(msg.filename, msg.content, msg.mime),
  };
  const handler = handlers[msg && msg.type];
  if (!handler) return false;
  handler()
    .then(result => sendResponse({ ok: true, result }))
    .catch(e => sendResponse({ ok: false, error: e && e.message ? e.message : String(e) }));
  return true; // ответ асинхронный
});

const fetchCss = async url => {
  const resp = await fetch(url, { credentials: 'include' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  return resp.text();
};

const openPreview = async (html, tab) => {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await chrome.storage.session.set({ [`preview:${id}`]: html });
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`preview/preview.html?id=${id}`),
    index: tab ? tab.index + 1 : undefined,
    openerTabId: tab ? tab.id : undefined,
  });
};

const download = async (filename, content, mime = 'text/html') => {
  const url = `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
  await chrome.downloads.download({ url, filename, saveAs: true });
};

/* ---------------------------- Извлечение JS (CDP) ---------------------------- */

// Выполняется в main world страницы на каждом элементе (this = элемент):
// достаёт обработчики, которые хранят фреймворки (jQuery, React, Vue 3).
const FRAMEWORK_HANDLERS_FN = `function () {
  const out = [];
  const src = f => { try { return Function.prototype.toString.call(f); } catch (e) { return String(f); } };
  try {
    const jq = window.jQuery || (window.$ && window.$.fn && window.$.fn.jquery ? window.$ : null);
    if (jq && typeof jq._data === 'function') {
      const ev = jq._data(this, 'events');
      if (ev) for (const type in ev) for (const h of ev[type]) {
        out.push({ kind: 'jQuery', type: type + (h.namespace ? '.' + h.namespace : ''), selector: h.selector || '', source: src(h.handler) });
      }
    }
  } catch (e) {}
  try {
    for (const key of Object.keys(this)) {
      if (key.startsWith('__reactProps$') || key.startsWith('__reactEventHandlers$')) {
        const props = this[key] || {};
        for (const name in props) {
          if (/^on[A-Z]/.test(name) && typeof props[name] === 'function') {
            out.push({ kind: 'React', type: name, selector: '', source: src(props[name]) });
          }
        }
      }
    }
  } catch (e) {}
  try {
    if (this._vei) for (const name in this._vei) {
      const inv = this._vei[name];
      if (inv && inv.value) {
        const list = Array.isArray(inv.value) ? inv.value : [inv.value];
        for (const f of list) if (typeof f === 'function') out.push({ kind: 'Vue', type: name, selector: '', source: src(f) });
      }
    }
  } catch (e) {}
  return out;
}`;

const FN_SOURCE = `function () {
  try { return Function.prototype.toString.call(this); } catch (e) { return String(this); }
}`;

const extractJs = async (tabId, includeGlobal) => {
  const target = { tabId };
  const scripts = new Map();
  const onEvent = (source, method, params) => {
    if (source.tabId === tabId && method === 'Debugger.scriptParsed') {
      scripts.set(params.scriptId, params.url || '');
    }
  };
  const send = (method, params = {}) => chrome.debugger.sendCommand(target, method, params);

  const fnSource = async objectId => {
    if (!objectId) return '';
    const { result } = await send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: FN_SOURCE,
      returnByValue: true,
    });
    return result.value || '';
  };

  const collectListeners = async objectId => {
    const { listeners } = await send('DOMDebugger.getEventListeners', { objectId, depth: 0 });
    return Promise.all(
      listeners.map(async l => ({
        type: l.type,
        useCapture: l.useCapture,
        passive: l.passive,
        once: l.once,
        url: scripts.get(l.scriptId) || '',
        line: l.lineNumber + 1,
        column: l.columnNumber + 1,
        source: await fnSource(l.handler && l.handler.objectId),
      })),
    );
  };

  chrome.debugger.onEvent.addListener(onEvent);
  let attached = false;
  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    await send('Debugger.enable');
    // не останавливаться на `debugger;` и брейкпоинтах, пока мы подключены
    await send('Debugger.setSkipAllPauses', { skip: true });

    const { result: arr } = await send('Runtime.evaluate', {
      expression: 'Array.from(document.querySelectorAll("[data-eg-js]"))',
      objectGroup: 'eg',
    });
    const { result: props } = await send('Runtime.getProperties', { objectId: arr.objectId, ownProperties: true });
    const elementIds = props.filter(p => /^\d+$/.test(p.name) && p.value && p.value.objectId).map(p => p.value.objectId);

    const elements = await Promise.all(
      elementIds.map(async objectId => {
        const [{ result: idRes }, listeners, { result: fw }] = await Promise.all([
          send('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration: 'function () { return this.getAttribute("data-eg-js"); }',
            returnByValue: true,
          }),
          collectListeners(objectId),
          send('Runtime.callFunctionOn', { objectId, functionDeclaration: FRAMEWORK_HANDLERS_FN, returnByValue: true }),
        ]);
        return { id: idRes.value, listeners, framework: fw.value || [] };
      }),
    );

    const global = [];
    if (includeGlobal) {
      for (const expr of ['document', 'window']) {
        const { result: obj } = await send('Runtime.evaluate', { expression: expr, objectGroup: 'eg' });
        const listeners = await collectListeners(obj.objectId);
        global.push({ target: expr, listeners });
      }
    }
    await send('Runtime.releaseObjectGroup', { objectGroup: 'eg' });
    return { elements, global };
  } finally {
    chrome.debugger.onEvent.removeListener(onEvent);
    if (attached) {
      try {
        await chrome.debugger.detach(target);
      } catch (e) {
        // вкладка могла закрыться — не страшно
      }
    }
  }
};
