/*
 * Сборка результата: HTML + CSS + JS, единый документ, копирование, скачивание, превью.
 */
(function () {
  'use strict';
  const EG = globalThis.__EG__;
  const P = EG.pure;
  const MAX_JS_ELEMENTS = 5000;

  /* ------------------------------- JS (CDP) ------------------------------- */

  /** Помечает элементы, просит background вытащить обработчики через отладчик. */
  const extractJs = async includeGlobal => {
    const sels = EG.normalizedSelections();
    if (!sels.length) throw new Error('Ничего не выделено');
    let els = sels.flatMap(EG.includedElements);
    const warnings = [];
    if (els.length > MAX_JS_ELEMENTS) {
      warnings.push(`Слишком много элементов (${els.length}), проверены первые ${MAX_JS_ELEMENTS}`);
      els = els.slice(0, MAX_JS_ELEMENTS);
    }
    els.forEach((el, i) => el.setAttribute('data-eg-js', String(i)));
    let res;
    try {
      res = await EG.send({ type: 'extractJs', includeGlobal });
    } finally {
      els.forEach(el => el.removeAttribute('data-eg-js'));
    }
    const byElement = new Map();
    for (const entry of res.elements) {
      const el = els[Number(entry.id)];
      // обработчики из атрибутов onclick="..." уже есть в HTML
      entry.listeners = entry.listeners.filter(l => !isAttributeHandler(l, el));
      if (el && (entry.listeners.length || entry.framework.length)) byElement.set(el, entry);
    }
    EG.state.jsResult = { byElement, global: res.global || [], warnings };
    return EG.state.jsResult;
  };

  const isAttributeHandler = (l, el) =>
    el && el.hasAttribute(`on${l.type}`) && new RegExp(`^function on${l.type}\\s*\\(event\\)`).test(l.source.trim());

  const JQ_DISPATCHER = /\.event\.dispatch|jQuery\.event|\.dispatch\.apply\(/;

  const REACT_EVENT_MAP = { DoubleClick: 'dblclick' };
  const reactToDom = name => {
    const bare = name.replace(/^on/, '').replace(/Capture$/, '');
    return REACT_EVENT_MAP[bare] || bare.toLowerCase();
  };

  const srcLocation = l => (l.url ? `${l.url}:${l.line}:${l.column}` : `inline <script>:${l.line}:${l.column}`);

  const commentOut = (src, reason) =>
    `/* ${reason}\n${String(src).replace(/\*\//g, '* /')}\n*/`;

  /** Токены (id/классы) фрагмента — для поиска «связанных» делегированных обработчиков. */
  const fragmentTokens = parts => {
    const tokens = new Set();
    for (const part of parts) {
      for (const el of part.included) {
        if (el.id && el.id.length >= 3) tokens.add(el.id);
        for (const c of el.classList) if (c.length >= 3) tokens.add(c);
      }
    }
    return tokens;
  };

  /** Генерация JS-кода из результата extractJs для элементов, попавших в выделение. */
  const buildJs = (parts, idOf) => {
    const res = EG.state.jsResult;
    if (!res) return { js: '', count: 0 };
    const sources = new Map(); // нормализованный исходник -> { name, uses }
    const blocks = [];
    let count = 0;

    const ref = source => {
      if (!sources.has(source)) sources.set(source, { name: `h${sources.size + 1}`, uses: 0, src: source });
      const s = sources.get(source);
      s.uses++;
      return s;
    };

    const items = []; // { header, lines: [{event, opts, source, note}] }
    for (const part of parts) {
      for (const el of part.included) {
        const entry = res.byElement.get(el);
        if (!entry) continue;
        const id = idOf.get(el);
        const lines = [];
        const hasJq = entry.framework.some(f => f.kind === 'jQuery');
        for (const l of entry.listeners) {
          const expr = P.toFunctionExpression(l.source);
          const opts = [l.useCapture && 'capture: true', l.passive && 'passive: true', l.once && 'once: true'].filter(Boolean);
          if (hasJq && JQ_DISPATCHER.test(l.source)) {
            lines.push({ comment: `// ${l.type}: внутренний диспетчер jQuery — см. jQuery-обработчики ниже` });
          } else if (!expr) {
            lines.push({ comment: `// ${l.type}: нативная/связанная (bind) функция — исходник недоступен (${srcLocation(l)})` });
          } else {
            lines.push({ note: `${l.type} — ${srcLocation(l)}`, event: l.type, opts, src: ref(expr) });
          }
        }
        for (const f of entry.framework) {
          const expr = P.toFunctionExpression(f.source);
          const event = f.kind === 'React' ? reactToDom(f.type) : f.type.split('.')[0];
          const note = `${f.kind}: ${f.type}${f.selector ? ` (делегирован на "${f.selector}")` : ''}`;
          if (!expr) lines.push({ comment: `// ${note}: исходник недоступен` });
          else if (f.selector) lines.push({ comment: `// ${note}\n${commentOut(expr, 'делегированный обработчик')}` });
          else lines.push({ note, event, opts: [], src: ref(expr) });
        }
        if (lines.length) items.push({ header: `[${id}] ${EG.describe(el, 4)}`, id, lines });
      }
    }

    // делегированные обработчики на document/window
    const globalLines = [];
    if (res.global.length) {
      const tokens = fragmentTokens(parts);
      for (const g of res.global) {
        for (const l of g.listeners) {
          const related = [...tokens].some(t => l.source.includes(t));
          if (!related) {
            globalLines.push(`// ${g.target} ${l.type} — ${srcLocation(l)} (не упоминает классы/id фрагмента)`);
            continue;
          }
          const expr = P.toFunctionExpression(l.source);
          if (!expr) continue;
          count++;
          globalLines.push(`// ${g.target} ${l.type} — ${srcLocation(l)}`);
          globalLines.push(`${g.target}.addEventListener(${JSON.stringify(l.type)}, ${expr}${l.useCapture ? ', true' : ''});`);
        }
      }
    }

    // функции, используемые несколько раз, выносим в константы
    const shared = [...sources].filter(([, s]) => s.uses > 1);
    shared.forEach(([src, s]) => blocks.push(`const ${s.name} = ${src};`));
    for (const item of items) {
      blocks.push(`\n// ── ${item.header} ──`);
      for (const line of item.lines) {
        if (line.comment) {
          blocks.push(line.comment);
          continue;
        }
        count++;
        const fn = line.src.uses > 1 ? line.src.name : line.src.src;
        const opts = line.opts.length ? `, { ${line.opts.join(', ')} }` : '';
        blocks.push(`// ${line.note}`);
        blocks.push(`egEl(${item.id})?.addEventListener(${JSON.stringify(line.event)}, ${fn}${opts});`);
      }
    }
    if (globalLines.length) {
      blocks.push('\n// ── Обработчики на document/window (возможно делегированные) ──');
      blocks.push(...globalLines);
    }
    if (!count && !blocks.length) return { js: '', count: 0 };
    const needsJq = items.some(i => i.lines.some(l => l.note && l.note.startsWith('jQuery')));

    const js = [
      '// Обработчики событий, извлечённые Element Grabber через отладчик.',
      '// ВНИМАНИЕ: функции вырваны из своих модулей/замыканий — внешние переменные,',
      '// импорты и состояние фреймворков здесь недоступны. Минифицированный код оставлен как есть.',
      '(() => {',
      "const egEl = id => document.querySelector(`[data-eg-js=\"${id}\"]`);",
      ...blocks,
      '})();',
    ].join('\n');
    return { js, count, needsJq };
  };

  /** Тег подключения jQuery: тот же файл, что на странице, иначе CDN нужной версии. */
  const jqueryTag = () => {
    const own = [...document.scripts].find(s => /jquery[\w.-]*\.js/i.test(s.src));
    const src = own ? own.src : 'https://code.jquery.com/jquery-3.7.1.min.js';
    return `<script src="${P.escapeAttr(src)}"></script>`;
  };

  /* --------------------------------- сборка --------------------------------- */

  /**
   * opts: { cssMode: 'rules' | 'computed', context, inherit, pretty }
   * Возвращает { html, css, js, doc, stats, warnings }.
   */
  const run = async opts => {
    const sels = EG.normalizedSelections();
    if (!sels.length) throw new Error('Ничего не выделено');
    const useContext = opts.cssMode === 'rules' && opts.context;

    const parts = sels.map((sel, i) => {
      const c = EG.html.cloneSelection(sel);
      const part = { ...c, included: new Set(c.pairs.map(p => p[0])), ctxClass: `eg-ctx-${i + 1}` };
      const wrap = EG.html.wrapWithContext(part, useContext);
      part.outer = wrap.outer;
      part.ancestors = wrap.ancestors;
      return part;
    });

    // метки для JS: data-eg-js на клонах элементов с обработчиками
    const idOf = new Map();
    if (EG.state.jsResult) {
      let n = 0;
      for (const part of parts) {
        for (const [orig, clone] of part.pairs) {
          if (EG.state.jsResult.byElement.has(orig)) {
            idOf.set(orig, ++n);
            clone.setAttribute('data-eg-js', String(n));
          }
        }
      }
    }

    const cssRes = opts.cssMode === 'computed' ? await EG.css.computedMode(parts) : await EG.css.rulesMode(parts, opts);

    if (opts.cssMode === 'rules' && !opts.context && opts.inherit) {
      parts.forEach(p => {
        const wrap = document.createElement('div');
        wrap.className = p.ctxClass;
        wrap.appendChild(p.outer);
        p.outer = wrap;
      });
    }

    const html = parts.map(p => EG.html.serialize(p.outer, p.shadow, opts.pretty)).join('\n\n');
    const jsRes = buildJs(parts, idOf);
    const warnings = [
      ...parts.flatMap(p => p.warnings),
      ...cssRes.warnings,
      ...((EG.state.jsResult && EG.state.jsResult.warnings) || []),
    ];

    const htmlAttrs = useContext ? EG.html.docAttrs(document.documentElement) : '';
    const bodyAttrs = useContext ? EG.html.docAttrs(document.body) : '';
    const title = `Fragment — ${location.hostname || 'page'}`;
    const doc = [
      '<!DOCTYPE html>',
      `<html${htmlAttrs}>`,
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<title>${P.escapeHtml(title)}</title>`,
      `<!-- Источник: ${P.escapeHtml(location.href)} -->`,
      '<style>',
      cssRes.css.trim(),
      '</style>',
      '</head>',
      `<body${bodyAttrs}>`,
      html,
      jsRes.needsJq ? jqueryTag() : '',
      jsRes.js ? `<script>\n${jsRes.js.replace(/<\/script/gi, '<\\/script')}\n</script>` : '',
      '</body>',
      '</html>',
      '',
    ]
      .filter(s => s !== '')
      .join('\n');

    return {
      html,
      css: cssRes.css,
      js: jsRes.js,
      doc,
      warnings,
      stats: {
        elements: parts.reduce((n, p) => n + p.pairs.length, 0),
        ...cssRes.stats,
        handlers: jsRes.count,
      },
    };
  };

  /* ------------------------------ вывод наружу ------------------------------ */

  const copyText = async (text, shadowRoot) => {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (e) {
      // нет фокуса / не-HTTPS — запасной путь
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    (shadowRoot || document.body).appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('Буфер обмена недоступен');
  };

  const fileName = () => {
    const host = (location.hostname || 'page').replace(/[^\w.-]+/g, '_');
    const d = new Date();
    const pad = x => String(x).padStart(2, '0');
    return `fragment-${host}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.html`;
  };

  const downloadDoc = doc => EG.send({ type: 'download', filename: fileName(), content: doc, mime: 'text/html' });
  const previewDoc = doc => EG.send({ type: 'openPreview', html: doc });

  EG.exporter = { run, extractJs, copyText, downloadDoc, previewDoc };
})();
