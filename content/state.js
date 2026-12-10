/*
 * Общее состояние и утилиты content-скриптов. Всё живёт в globalThis.__EG__
 * (изолированный мир расширения, странице не виден).
 */
(function () {
  'use strict';
  const EG = (globalThis.__EG__ = globalThis.__EG__ || {});

  /**
   * selections: [{ el: Element, excluded: Set<Element> }]
   *   el — граница выделения (корень фрагмента),
   *   excluded — узлы внутри границы, исключённые из результата.
   */
  EG.state = {
    selections: [],
    picking: false,
    jsResult: null, // результат «Извлечь JS»: Map<Element, {...}>
    listeners: new Set(),
  };

  /** Подписка на изменения состояния (перерисовка панели, рамок). */
  EG.onChange = fn => EG.state.listeners.add(fn);
  EG.emit = () => EG.state.listeners.forEach(fn => fn());

  /** Короткая подпись элемента: tag#id.cls1.cls2 */
  EG.describe = (el, maxClasses = 3) => {
    if (!el || el.nodeType !== 1) return '';
    let s = el.tagName.toLowerCase();
    if (el.id) s += `#${el.id}`;
    const cls = typeof el.className === 'string' ? el.className : el.getAttribute('class') || '';
    const list = cls.split(/\s+/).filter(Boolean);
    s += list
      .slice(0, maxClasses)
      .map(c => `.${c}`)
      .join('');
    if (list.length > maxClasses) s += '…';
    return s;
  };

  /** Включён ли элемент в выделение (не лежит внутри исключённого поддерева). */
  EG.isExcluded = (sel, el) => {
    for (let n = el; n && n !== sel.el.parentNode; n = n.parentElement) {
      if (sel.excluded.has(n)) return true;
    }
    return false;
  };

  /** Все элементы выделения (корень + потомки) без исключённых поддеревьев. */
  EG.includedElements = sel => {
    const out = [];
    const walk = el => {
      if (sel.excluded.has(el)) return;
      out.push(el);
      for (const child of el.children) walk(child);
    };
    walk(sel.el);
    return out;
  };

  /**
   * Выделения без вложенных друг в друга: если граница одного выделения
   * лежит внутри другого, она уже попадёт в результат.
   */
  EG.normalizedSelections = () => {
    const sels = EG.state.selections.filter(s => s.el.isConnected);
    return sels.filter(s => !sels.some(o => o !== s && o.el.contains(s.el)));
  };

  EG.addSelection = el => {
    if (EG.state.selections.some(s => s.el === el)) return;
    EG.state.selections.push({ el, excluded: new Set() });
    EG.state.jsResult = null;
    EG.emit();
  };

  EG.removeSelection = el => {
    EG.state.selections = EG.state.selections.filter(s => s.el !== el);
    EG.state.jsResult = null;
    EG.emit();
  };

  EG.setSelections = els => {
    EG.state.selections = els.map(el => ({ el, excluded: new Set() }));
    EG.state.jsResult = null;
    EG.emit();
  };

  /** Перенести границу выделения на другой элемент (предка или потомка). */
  EG.moveBoundary = (sel, el) => {
    sel.el = el;
    // исключения вне новой границы больше не нужны
    sel.excluded = new Set([...sel.excluded].filter(x => x !== el && el.contains(x)));
    EG.state.jsResult = null;
    EG.emit();
  };

  EG.toggleExcluded = (sel, el) => {
    if (sel.excluded.has(el)) sel.excluded.delete(el);
    else sel.excluded.add(el);
    EG.state.jsResult = null;
    EG.emit();
  };

  /** chrome.runtime.sendMessage с разворачиванием {ok, result, error}. */
  EG.send = msg =>
    new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(msg, resp => {
        const err = chrome.runtime.lastError;
        if (err) return reject(new Error(err.message));
        if (!resp) return reject(new Error('no response'));
        if (!resp.ok) return reject(new Error(resp.error));
        resolve(resp.result);
      });
    });
})();
