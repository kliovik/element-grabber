/*
 * Извлечение CSS.
 *  rules    — исходные CSS-правила страницы, применимые к выделенным элементам
 *             (+ @media/@supports/@layer-обёртки, var(), @keyframes, @font-face, @property);
 *  computed — снимок вычисленных стилей: каждому элементу класс eg-N со свойствами,
 *             отличающимися от дефолтных для его тега.
 */
(function () {
  'use strict';
  const EG = globalThis.__EG__;
  const P = EG.pure;

  /* ------------------------------ загрузка листов ------------------------------ */

  const fetched = new Map(); // url -> Promise<CSSRuleList | null>
  const IMPORT_RE = /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?\s*([^;]*);/g;

  /**
   * Скачивает кросс-доменный лист через background и разбирает его.
   * Возвращает массив entries {rules, base, media} (сначала @import, потом сам лист).
   */
  const loadByUrl = async (url, media, warnings, depth = 0) => {
    if (depth > 5) return [];
    let text;
    try {
      text = await EG.send({ type: 'fetchCss', url });
    } catch (e) {
      warnings.push(`Не удалось загрузить ${url}: ${e.message}`);
      return [];
    }
    const entries = [];
    let m;
    IMPORT_RE.lastIndex = 0;
    const imports = [];
    while ((m = IMPORT_RE.exec(text))) imports.push({ url: P.absolutizeUrl(m[2], url), media: m[3].trim() });
    for (const imp of imports) {
      entries.push(...(await loadByUrl(imp.url, joinMedia(media, imp.media), warnings, depth + 1)));
    }
    try {
      const sheet = new CSSStyleSheet({ baseURL: url });
      sheet.replaceSync(text.replace(IMPORT_RE, ''));
      entries.push({ rules: sheet.cssRules, base: url, media });
    } catch (e) {
      warnings.push(`Не удалось разобрать ${url}: ${e.message}`);
    }
    return entries;
  };

  const joinMedia = (a, b) => {
    const norm = x => (x && x.trim() && x.trim() !== 'all' ? x.trim() : '');
    const A = norm(a);
    const B = norm(b);
    if (A && B) return `${A} and ${B}`;
    return A || B;
  };

  /** Все листы как плоский список entries в порядке каскада. */
  const loadSheet = async (sheet, media, warnings, depth = 0) => {
    if (depth > 5) return [];
    const ownMedia = joinMedia(media, sheet.media && sheet.media.mediaText);
    let rules;
    try {
      rules = sheet.cssRules;
    } catch (e) {
      rules = null;
    }
    if (!rules) {
      if (!sheet.href) return [];
      if (!fetched.has(sheet.href)) fetched.set(sheet.href, loadByUrl(sheet.href, '', warnings));
      const entries = await fetched.get(sheet.href);
      return entries.map(e => ({ ...e, media: joinMedia(ownMedia, e.media) }));
    }
    const entries = [];
    for (const rule of rules) {
      if (rule instanceof CSSImportRule && rule.styleSheet) {
        entries.push(...(await loadSheet(rule.styleSheet, joinMedia(ownMedia, rule.media.mediaText), warnings, depth + 1)));
      }
    }
    entries.push({ rules, base: sheet.href || document.baseURI, media: ownMedia });
    return entries;
  };

  const loadAll = async warnings => {
    const entries = [];
    for (const sheet of document.styleSheets) {
      if (sheet.disabled) continue;
      entries.push(...(await loadSheet(sheet, '', warnings)));
    }
    for (const sheet of document.adoptedStyleSheets || []) {
      entries.push(...(await loadSheet(sheet, '', warnings)));
    }
    return entries;
  };

  /* ------------------------------ обход правил ------------------------------ */

  const isGrouping = rule =>
    rule.cssRules &&
    !(rule instanceof CSSStyleRule) &&
    !(typeof CSSKeyframesRule !== 'undefined' && rule instanceof CSSKeyframesRule);

  const prelude = rule => rule.cssText.slice(0, rule.cssText.indexOf('{')).trim();

  /**
   * Обходит правила, собирая применимые и at-rules-зависимости.
   * match(selectorText) -> boolean; если match = null — собираются только at-rules.
   */
  const walk = (rules, base, match, acc) => {
    const out = [];
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        if (match && match(rule.selectorText)) out.push(P.rewriteCssUrls(rule.cssText, base));
      } else if (typeof CSSKeyframesRule !== 'undefined' && rule instanceof CSSKeyframesRule) {
        acc.keyframes.set(rule.name, P.rewriteCssUrls(rule.cssText, base));
      } else if (rule instanceof CSSFontFaceRule) {
        const family = P.fontFamilies(rule.style.getPropertyValue('font-family'))[0] || '';
        acc.fontFaces.push({ family, text: P.rewriteCssUrls(rule.cssText, base) });
      } else if (typeof CSSPropertyRule !== 'undefined' && rule instanceof CSSPropertyRule) {
        acc.properties.set(rule.name, rule.cssText);
      } else if (typeof CSSCounterStyleRule !== 'undefined' && rule instanceof CSSCounterStyleRule) {
        acc.counterStyles.set(rule.name, rule.cssText);
      } else if (typeof CSSLayerStatementRule !== 'undefined' && rule instanceof CSSLayerStatementRule) {
        if (match) out.push(rule.cssText);
      } else if (rule instanceof CSSImportRule) {
        // уже развёрнуто в loadSheet
      } else if (isGrouping(rule)) {
        const inner = walk(rule.cssRules, base, match, acc);
        if (inner.length) out.push(`${prelude(rule)} {\n${inner.join('\n')}\n}`);
      }
    }
    return out;
  };

  const newAcc = () => ({ keyframes: new Map(), fontFaces: [], properties: new Map(), counterStyles: new Map() });

  /** Проверка «правило применяется хотя бы к одному элементу выделения/контекста». */
  const makeMatcher = (parts, contextEls) => {
    const cache = new Map();
    const test = selector => {
      try {
        for (const part of parts) {
          const rootEl = part.sel.el;
          if (rootEl.matches(selector)) return true;
          for (const el of rootEl.querySelectorAll(selector)) if (part.included.has(el)) return true;
        }
        for (const el of contextEls) if (el.matches(selector)) return true;
      } catch (e) {
        // неподдерживаемый/невалидный после зачистки селектор
      }
      return false;
    };
    return selectorText => {
      if (cache.has(selectorText)) return cache.get(selectorText);
      const result = P.splitSelectorList(selectorText).some(part => test(P.stripPseudo(part)));
      cache.set(selectorText, result);
      return result;
    };
  };

  /* ------------------------------ зависимости ------------------------------ */

  const PSEUDOS = ['::before', '::after'];

  const computedNames = (parts, prop, split) => {
    const names = new Set();
    for (const part of parts) {
      for (const el of part.included) {
        split(getComputedStyle(el).getPropertyValue(prop)).forEach(n => names.add(n));
        for (const ps of PSEUDOS) split(getComputedStyle(el, ps).getPropertyValue(prop)).forEach(n => names.add(n));
      }
    }
    return names;
  };

  const declValues = (cssText, propRe) => {
    const names = new Set();
    const re = new RegExp(`(?:^|[;{\\s])(?:${propRe})\\s*:\\s*([^;}]+)`, 'gi');
    let m;
    while ((m = re.exec(cssText))) {
      m[1].split(/[\s,]+/).forEach(t => names.add(t.replace(/^["']|["']$/g, '').toLowerCase()));
    }
    return names;
  };

  /** @font-face, @keyframes, @property, @counter-style, :root{--vars}, используемые фрагментом. */
  const dependencies = (cssBody, parts, acc, varContextEl) => {
    const inlineStyles = parts
      .flatMap(p => [...p.included].map(el => el.getAttribute('style') || ''))
      .join(';');
    const scan = `${cssBody}\n${inlineStyles}`;
    const lower = scan.toLowerCase();

    // переменные
    const vars = P.collectVarRefs(scan);
    const varCs = getComputedStyle(varContextEl);
    const varDecls = [];
    for (const name of vars) {
      // уже определена во включённых правилах — fallback не нужен
      if (new RegExp(`(^|[;{\\s])${name}\\s*:`).test(cssBody)) continue;
      const v = varCs.getPropertyValue(name).trim();
      if (v) varDecls.push(`${name}: ${v};`);
    }

    // анимации
    const animUsed = computedNames(parts, 'animation-name', P.splitNameList);
    declValues(scan, 'animation|animation-name').forEach(n => animUsed.add(n));
    const keyframes = [...acc.keyframes].filter(([name]) => animUsed.has(name) || animUsed.has(name.toLowerCase()));

    // шрифты
    const families = new Set(computedNames(parts, 'font-family', P.fontFamilies));
    const fontFaces = acc.fontFaces.filter(f => f.family && (families.has(f.family) || lower.includes(f.family)));

    const properties = [...acc.properties].filter(([name]) => vars.has(name)).map(([, t]) => t);
    const counters = [...acc.counterStyles].filter(([name]) => lower.includes(name.toLowerCase())).map(([, t]) => t);

    return {
      head: [
        ...properties,
        ...counters,
        varDecls.length ? `:root {\n${varDecls.join('\n')}\n}` : '',
        ...fontFaces.map(f => f.text),
      ].filter(Boolean),
      tail: keyframes.map(([, t]) => t),
      stats: { vars: varDecls.length, keyframes: keyframes.length, fontFaces: fontFaces.length },
    };
  };

  /* ------------------------- дефолтные стили (iframe) ------------------------- */

  let frame = null;
  const defaultsCache = new Map();

  const defaultsFor = tag => {
    if (defaultsCache.has(tag)) return defaultsCache.get(tag);
    if (!frame) {
      frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:absolute!important;width:0!important;height:0!important;border:0!important;visibility:hidden!important';
      document.documentElement.appendChild(frame);
      frame.contentDocument.open();
      frame.contentDocument.write('<!DOCTYPE html><html><head></head><body></body></html>');
      frame.contentDocument.close();
    }
    const doc = frame.contentDocument;
    const el = doc.createElement(tag);
    doc.body.appendChild(el);
    const cs = frame.contentWindow.getComputedStyle(el);
    const map = new Map();
    for (let i = 0; i < cs.length; i++) map.set(cs[i], cs.getPropertyValue(cs[i]));
    el.remove();
    defaultsCache.set(tag, map);
    return map;
  };

  const releaseFrame = () => {
    if (frame) frame.remove();
    frame = null;
    defaultsCache.clear();
  };

  const INHERITED_RE =
    /^(color|cursor|direction|visibility|quotes|hyphens|orphans|widows|writing-mode|caret-color|accent-color|color-scheme|pointer-events|image-rendering|paint-order|tab-size|empty-cells|caption-side|border-collapse|border-spacing|line-height|line-break|letter-spacing|word-spacing|word-break|word-wrap|overflow-wrap|white-space|white-space-collapse|text-wrap|text-wrap-mode|text-wrap-style|print-color-adjust|font|font-.*|list-style.*|text-(align|align-last|indent|transform|shadow|rendering|justify|orientation|underline-position|emphasis.*|size-adjust)|fill.*|stroke.*|-webkit-text-(fill-color|stroke.*)|-webkit-font-smoothing|ruby-position|hanging-punctuation)$/;

  const WEBKIT_KEEP = /^-webkit-(line-clamp|box-orient|text-fill-color|text-stroke.*|background-clip|font-smoothing|tap-highlight-color|appearance|mask.*|box-reflect)$/;

  const skipProp = prop =>
    prop.startsWith('--') ||
    (prop.startsWith('-webkit-') && !WEBKIT_KEEP.test(prop)) ||
    /(^|-)(block|inline)(-|$)/.test(prop) ||
    /^(inset-|contain-intrinsic-)/.test(prop) ||
    /^border-(start|end)-(start|end)-radius$/.test(prop);

  /** Объявления computed-стиля, отличающиеся от дефолтов тега (и от родителя для наследуемых). */
  const diffDecls = (cs, defaults, parentCs) => {
    const decls = [];
    for (let i = 0; i < cs.length; i++) {
      const prop = cs[i];
      if (skipProp(prop)) continue;
      const v = cs.getPropertyValue(prop);
      if (!v) continue;
      if (parentCs && INHERITED_RE.test(prop) && parentCs.getPropertyValue(prop) === v) continue;
      if (!parentCs || !INHERITED_RE.test(prop)) {
        if (defaults.get(prop) === v) continue;
      }
      decls.push(`${prop}: ${v};`);
    }
    return decls;
  };

  /** Наследуемые свойства родителя границы — для обёртки, когда контекст предков выключен. */
  const inheritedCss = (el, selector) => {
    const parent = el.parentElement;
    if (!parent) return '';
    const cs = getComputedStyle(parent);
    const defaults = defaultsFor('div');
    const decls = [];
    for (let i = 0; i < cs.length; i++) {
      const prop = cs[i];
      if (skipProp(prop) || !INHERITED_RE.test(prop)) continue;
      const v = cs.getPropertyValue(prop);
      if (v && defaults.get(prop) !== v) decls.push(`${prop}: ${v};`);
    }
    return decls.length ? `${selector} {\n${decls.join('\n')}\n}` : '';
  };

  /* --------------------------------- режимы --------------------------------- */

  /**
   * parts: [{ sel, included: Set<Element>, pairs, root, ancestors, ctxClass }]
   * opts: { context: bool, inherit: bool }
   */
  const rulesMode = async (parts, opts) => {
    const warnings = [];
    const entries = await loadAll(warnings);
    const contextEls = opts.context
      ? [...new Set(parts.flatMap(p => p.ancestors)), document.body, document.documentElement].filter(Boolean)
      : [];
    const match = makeMatcher(parts, contextEls);
    const acc = newAcc();
    const body = [];
    let ruleCount = 0;
    for (const entry of entries) {
      const out = walk(entry.rules, entry.base, match, acc);
      ruleCount += out.length;
      if (!out.length) continue;
      body.push(entry.media ? `@media ${entry.media} {\n${out.join('\n')}\n}` : out.join('\n'));
    }
    const cssBody = body.join('\n');
    const varContext = opts.context ? document.documentElement : parts[0].sel.el.parentElement || document.documentElement;
    const deps = dependencies(cssBody, parts, acc, varContext);
    const inherit = [];
    if (!opts.context && opts.inherit) {
      parts.forEach(p => {
        const css = inheritedCss(p.sel.el, `.${p.ctxClass}`);
        if (css) inherit.push(css);
      });
      releaseFrame();
    }
    const css = [...deps.head, ...inherit, cssBody, ...deps.tail].filter(Boolean).join('\n');
    return { css: P.formatCss(css), warnings, stats: { rules: ruleCount, sheets: entries.length, ...deps.stats } };
  };

  const computedMode = async parts => {
    const warnings = [];
    const entries = await loadAll(warnings);
    const acc = newAcc();
    entries.forEach(e => walk(e.rules, e.base, null, acc));
    const rules = [];
    let n = 0;
    try {
      for (const part of parts) {
        for (const [orig, clone] of part.pairs) {
          const cls = `eg-${++n}`;
          clone.classList.add(cls);
          const cs = getComputedStyle(orig);
          const isRoot = orig === part.sel.el;
          const parentCs = isRoot ? null : getComputedStyle(orig.parentElement);
          const decls = diffDecls(cs, defaultsFor(orig.tagName.toLowerCase()), parentCs);
          if (decls.length) rules.push(`.${cls} {\n${decls.join('\n')}\n}`);
          for (const ps of PSEUDOS) {
            const pcs = getComputedStyle(orig, ps);
            const content = pcs.getPropertyValue('content');
            if (!content || content === 'none' || content === 'normal') continue;
            const pdecls = diffDecls(pcs, defaultsFor('span'), cs);
            if (!pdecls.some(d => d.startsWith('content:'))) pdecls.unshift(`content: ${content};`);
            rules.push(`.${cls}${ps} {\n${pdecls.join('\n')}\n}`);
          }
        }
      }
    } finally {
      releaseFrame();
    }
    const cssBody = P.rewriteCssUrls(rules.join('\n'), document.baseURI);
    const deps = dependencies(cssBody, parts, acc, document.documentElement);
    // переменные в computed-режиме уже подставлены — блок :root не нужен
    const head = deps.head.filter(t => !t.startsWith(':root'));
    const css = [...head, cssBody, ...deps.tail].join('\n');
    return { css: P.formatCss(css), warnings, stats: { rules: rules.length, ...deps.stats } };
  };

  EG.css = { rulesMode, computedMode };
})();
