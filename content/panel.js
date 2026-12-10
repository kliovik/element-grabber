/*
 * Плавающая панель расширения (Shadow DOM) — связывает выбор, дерево и экспорт.
 * Подключается последней: создаёт UI и помечает EG.ready.
 */
(function () {
  'use strict';
  const EG = globalThis.__EG__;
  if (EG.ready) return;

  const OPTIONS_KEY = 'eg-options';
  const options = { cssMode: 'rules', context: true, inherit: true, pretty: true, includeGlobal: true };
  let result = null;
  let activeTab = 'doc';
  let busy = false;

  /* --------------------------------- каркас --------------------------------- */

  const host = document.createElement('div');
  host.id = '__element_grabber__';
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(EG.panelCss);
    shadow.adoptedStyleSheets = [sheet];
  } catch (e) {
    const style = document.createElement('style');
    style.textContent = EG.panelCss;
    shadow.appendChild(style);
  }
  document.documentElement.appendChild(host);
  EG.ui = { host, shadow };

  // события панели не должны доходить до обработчиков страницы
  ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress', 'input', 'change', 'focusin', 'focusout', 'contextmenu', 'wheel'].forEach(t =>
    host.addEventListener(t, e => e.stopPropagation()),
  );

  const layer = document.createElement('div');
  shadow.appendChild(layer);
  EG.overlay.init(layer);

  const h = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };

  const button = (text, cls, onClick, title) => {
    const b = h('button', `eg-btn ${cls || ''}`, text);
    if (title) b.title = title;
    b.addEventListener('click', onClick);
    return b;
  };

  const panel = h('div', 'eg-panel');
  shadow.appendChild(panel);

  // заголовок
  const header = h('div', 'eg-header');
  header.append(h('span', 'title', 'Element Grabber'));
  const collapseBtn = h('button', 'eg-icon-btn', '▁');
  collapseBtn.title = 'Свернуть';
  collapseBtn.addEventListener('click', () => panel.classList.toggle('eg-collapsed'));
  const closeBtn = h('button', 'eg-icon-btn', '✕');
  closeBtn.title = 'Закрыть (выделение сохранится)';
  closeBtn.addEventListener('click', () => hide());
  header.append(collapseBtn, closeBtn);
  panel.append(header);

  const body = h('div', 'eg-body');
  panel.append(body);

  // панель инструментов
  const toolbar = h('div', 'eg-toolbar');
  const pickBtn = button('Выделить', 'primary', () => EG.picker.toggle(), 'Выбрать элементы на странице');
  const extractBtn = button('Извлечь', '', () => doExtract(), 'Собрать HTML и CSS');
  const jsBtn = button('Извлечь JS', '', () => doExtractJs(), 'Подключить отладчик и вытащить обработчики событий');
  const clearBtn = button('Очистить', '', () => {
    EG.setSelections([]);
    result = null;
    renderOutput();
    setStatus('');
  });
  toolbar.append(pickBtn, extractBtn, jsBtn, clearBtn);
  body.append(toolbar);

  const hint = h('div', 'eg-hint');
  hint.innerHTML =
    '<kbd>Клик</kbd> — выбрать, <kbd>Shift</kbd>+клик — добавить/убрать, <kbd>↑</kbd>/<kbd>↓</kbd> — родитель/потомок, <kbd>Enter</kbd> — выбрать, <kbd>Esc</kbd> — выход';
  body.append(hint);

  const scroll = h('div', 'eg-scroll');
  body.append(scroll);

  // секция выделений
  const selSection = h('div', 'eg-section');
  selSection.append(h('h4', '', 'Выделение'));
  const selList = h('div');
  selSection.append(selList);
  scroll.append(selSection);

  // параметры
  const optSection = h('div', 'eg-section');
  optSection.append(h('h4', '', 'Параметры'));
  const optGrid = h('div', 'eg-options');
  optSection.append(optGrid);
  scroll.append(optSection);

  const optInputs = {};
  const radio = (value, text, title) => {
    const label = h('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'eg-css-mode';
    input.value = value;
    input.addEventListener('change', () => setOption('cssMode', value));
    label.append(input, text);
    label.title = title;
    optInputs[`cssMode:${value}`] = input;
    return label;
  };
  const checkbox = (key, text, title, full) => {
    const label = h('label', full ? 'full' : '');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => setOption(key, input.checked));
    label.append(input, text);
    label.title = title;
    optInputs[key] = input;
    return label;
  };
  optGrid.append(
    radio('rules', 'CSS: правила', 'Исходные CSS-правила страницы, применимые к элементам (с @media, var(), @keyframes, @font-face)'),
    radio('computed', 'CSS: computed', 'Снимок вычисленных стилей каждого элемента — надёжно, но многословно и с фиксированными размерами'),
    checkbox('context', 'Контекст предков', 'Обернуть фрагмент копиями предков (тег, id, class) и взять их стили — селекторы вида .parent .child продолжат работать'),
    checkbox('inherit', 'Унаслед. стили', 'Без контекста предков: перенести наследуемые свойства (шрифт, цвет…) родителя в обёртку'),
    checkbox('pretty', 'Форматировать HTML', 'Отступы и переносы строк в HTML'),
    checkbox('includeGlobal', 'JS: document/window', 'Также искать делегированные обработчики на document и window'),
  );

  // результат
  const outSection = h('div');
  const tabs = h('div', 'eg-tabs');
  const TABS = [
    ['doc', 'Документ'],
    ['html', 'HTML'],
    ['css', 'CSS'],
    ['js', 'JS'],
  ];
  const tabBtns = {};
  TABS.forEach(([key, text]) => {
    const t = h('button', 'eg-tab', text);
    t.addEventListener('click', () => {
      activeTab = key;
      renderOutput();
    });
    tabBtns[key] = t;
    tabs.append(t);
  });
  const output = document.createElement('textarea');
  output.className = 'eg-output';
  output.readOnly = true;
  output.spellcheck = false;
  output.placeholder = 'Выделите элементы и нажмите «Извлечь»';
  const outActions = h('div', 'eg-out-actions');
  const copyBtn = button('Копировать', '', () => doCopy());
  const downloadBtn = button('Скачать .html', '', () => run(() => EG.exporter.downloadDoc(result.doc), 'Файл сохранён'));
  const previewBtn = button('Превью', '', () => run(() => EG.exporter.previewDoc(result.doc), 'Превью открыто в новой вкладке'));
  outActions.append(copyBtn, downloadBtn, previewBtn);
  outSection.append(tabs, output, outActions);
  scroll.append(outSection);

  const status = h('div', 'eg-status');
  body.append(status);

  /* ------------------------------ перетаскивание ------------------------------ */

  header.addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    const r = panel.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    const move = ev => {
      panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - dx))}px`;
      panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - dy))}px`;
      panel.style.right = 'auto';
    };
    const up = () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
    e.preventDefault();
  });

  /* --------------------------------- рендер --------------------------------- */

  const setStatus = (text, isError) => {
    status.textContent = text;
    status.classList.toggle('error', Boolean(isError));
  };

  const renderSelections = () => {
    // сохраняем прокрутку деревьев
    const scrolls = [...selList.querySelectorAll('.eg-tree')].map(t => t.scrollTop);
    selList.textContent = '';
    const sels = EG.state.selections.filter(s => s.el.isConnected);
    if (!sels.length) {
      selList.append(h('div', 'eg-empty', 'Ничего не выделено. Нажмите «Выделить» и кликните по элементу на странице.'));
    } else {
      sels.forEach(sel => selList.append(EG.tree.render(sel)));
    }
    [...selList.querySelectorAll('.eg-tree')].forEach((t, i) => {
      if (scrolls[i]) t.scrollTop = scrolls[i];
    });
  };

  const renderControls = () => {
    const has = EG.state.selections.length > 0;
    pickBtn.textContent = EG.state.picking ? 'Готово' : 'Выделить';
    pickBtn.classList.toggle('active', EG.state.picking);
    pickBtn.classList.toggle('primary', !EG.state.picking);
    hint.style.display = EG.state.picking ? '' : 'none';
    extractBtn.disabled = !has || busy;
    jsBtn.disabled = !has || busy;
    clearBtn.disabled = !has || busy;
    extractBtn.classList.toggle('primary', has && !EG.state.picking);
    optInputs['cssMode:rules'].checked = options.cssMode === 'rules';
    optInputs['cssMode:computed'].checked = options.cssMode === 'computed';
    ['context', 'inherit', 'pretty', 'includeGlobal'].forEach(k => {
      optInputs[k].checked = options[k];
    });
    optInputs.context.disabled = options.cssMode !== 'rules';
    optInputs.inherit.disabled = options.cssMode !== 'rules' || options.context;
  };

  const renderOutput = () => {
    TABS.forEach(([key, text]) => {
      const btn = tabBtns[key];
      btn.classList.toggle('active', key === activeTab);
      btn.textContent = text;
      if (result && key !== 'doc') {
        const len = (result[key] || '').length;
        btn.append(h('span', 'count', ` ${len ? `${(len / 1024).toFixed(1)}k` : '—'}`));
      }
    });
    output.value = result ? result[activeTab] || (activeTab === 'js' ? jsPlaceholder() : '') : '';
    [copyBtn, downloadBtn, previewBtn].forEach(b => {
      b.disabled = !result;
    });
  };

  const jsPlaceholder = () =>
    EG.state.jsResult
      ? '// Обработчики событий у выделенных элементов не найдены.'
      : '// Нажмите «Извлечь JS»: расширение ненадолго подключит отладчик и соберёт обработчики событий.';

  const renderAll = () => {
    renderControls();
    renderSelections();
  };

  EG.onChange(renderAll);

  /* --------------------------------- действия --------------------------------- */

  const setOption = (key, value) => {
    options[key] = value;
    try {
      chrome.storage.local.set({ [OPTIONS_KEY]: options });
    } catch (e) {
      // контекст расширения мог устареть (расширение перезагружено)
    }
    renderControls();
    if (result) doExtract();
  };

  const run = async (fn, okText) => {
    if (busy) return;
    busy = true;
    renderControls();
    try {
      await fn();
      if (okText) setStatus(okText);
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      setStatus(
        /Extension context invalidated/i.test(msg) ? 'Расширение было перезагружено — обновите страницу.' : `Ошибка: ${msg}`,
        true,
      );
    } finally {
      busy = false;
      renderControls();
    }
  };

  const describeStats = r => {
    const s = r.stats;
    const bits = [`элементов: ${s.elements}`];
    if (options.cssMode === 'rules') bits.push(`CSS-правил: ${s.rules}`);
    else bits.push(`классов: ${s.rules}`);
    if (s.vars) bits.push(`переменных: ${s.vars}`);
    if (s.keyframes) bits.push(`@keyframes: ${s.keyframes}`);
    if (s.fontFaces) bits.push(`@font-face: ${s.fontFaces}`);
    if (EG.state.jsResult) bits.push(`обработчиков: ${s.handlers}`);
    let text = bits.join(' · ');
    if (r.warnings.length) text += `\n⚠ ${r.warnings.join('\n⚠ ')}`;
    return text;
  };

  const doExtract = () =>
    run(async () => {
      if (EG.state.picking) EG.picker.stop();
      setStatus('Собираю…');
      result = await EG.exporter.run(options);
      renderOutput();
      setStatus(describeStats(result));
    });

  const doExtractJs = () =>
    run(async () => {
      if (EG.state.picking) EG.picker.stop();
      setStatus('Подключаю отладчик и собираю обработчики…');
      await EG.exporter.extractJs(options.includeGlobal);
      result = await EG.exporter.run(options);
      activeTab = 'js';
      renderOutput();
      setStatus(describeStats(result));
    });

  const doCopy = () =>
    run(async () => {
      await EG.exporter.copyText(output.value, shadow);
    }, 'Скопировано в буфер обмена');

  /* ------------------------------ показать/скрыть ------------------------------ */

  const show = () => {
    host.style.display = '';
    EG.overlay.schedule();
  };

  const hide = () => {
    EG.picker.stop();
    host.style.display = 'none';
  };

  EG.panel = {
    show,
    hide,
    toggle: () => (host.style.display === 'none' ? show() : hide()),
  };

  try {
    chrome.storage.local.get(OPTIONS_KEY, data => {
      if (data && data[OPTIONS_KEY]) Object.assign(options, data[OPTIONS_KEY]);
      renderControls();
    });
  } catch (e) {
    // без сохранённых настроек
  }

  renderAll();
  renderOutput();
  EG.ready = true;
  // сразу в режим выделения — это основной сценарий
  EG.picker.start();
})();
