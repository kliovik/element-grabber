/*
 * Извлечение HTML: клонирование выделений, исключение узлов, абсолютизация URL,
 * перенос состояния форм, обёртка из предков, сериализация с форматированием.
 */
(function () {
  'use strict';
  const EG = globalThis.__EG__;
  const P = EG.pure;

  const VOID = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);
  const RAW = new Set(['pre', 'textarea', 'script', 'style', 'xmp', 'listing']);
  const URL_ATTRS = ['src', 'href', 'poster', 'action', 'formaction', 'data', 'background', 'xlink:href'];
  const CONTEXT_ATTRS = /^(id|class|style|dir|lang|role|data-[\w-]+|aria-[\w-]+)$/i;
  const SERVICE_ATTRS = ['data-eg-js'];

  /** Абсолютизация URL-атрибутов и url() в style. */
  const fixUrls = (clone, base) => {
    for (const name of URL_ATTRS) {
      const v = clone.getAttribute(name);
      if (v != null && v !== '') clone.setAttribute(name, P.absolutizeUrl(v, base));
    }
    const srcset = clone.getAttribute('srcset');
    if (srcset) clone.setAttribute('srcset', P.absolutizeSrcset(srcset, base));
    const style = clone.getAttribute('style');
    if (style && style.includes('url(')) clone.setAttribute('style', P.rewriteCssUrls(style, base));
  };

  /** Текущее состояние полей формы → атрибуты. */
  const fixFormState = (orig, clone) => {
    const tag = orig.tagName;
    if (tag === 'INPUT') {
      const type = (orig.type || '').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        clone.toggleAttribute('checked', orig.checked);
      } else if (type !== 'password' && type !== 'file') {
        if (orig.value) clone.setAttribute('value', orig.value);
      }
    } else if (tag === 'TEXTAREA') {
      clone.textContent = orig.value;
    } else if (tag === 'SELECT') {
      [...orig.options].forEach((opt, i) => {
        if (clone.options[i]) clone.options[i].toggleAttribute('selected', opt.selected);
      });
    }
  };

  /** canvas → img с текущим содержимым (если canvas не «испорчен» чужими картинками). */
  const fixCanvas = (orig, clone) => {
    if (orig.tagName !== 'CANVAS') return clone;
    try {
      const img = document.createElement('img');
      img.src = orig.toDataURL();
      for (const a of clone.attributes) if (a.name !== 'src') img.setAttribute(a.name, a.value);
      img.setAttribute('width', orig.width);
      img.setAttribute('height', orig.height);
      clone.replaceWith(img);
      return img;
    } catch (e) {
      return clone;
    }
  };

  /** HTML открытого shadow root (+ его adoptedStyleSheets) для declarative shadow DOM. */
  const shadowHtml = orig => {
    const sr = orig.shadowRoot;
    if (!sr) return null;
    let css = '';
    try {
      for (const sheet of sr.adoptedStyleSheets || []) {
        css += [...sheet.cssRules].map(r => r.cssText).join('\n');
      }
    } catch (e) {
      // нечитаемый лист — пропускаем
    }
    return (css ? `<style>${css}</style>` : '') + sr.innerHTML;
  };

  /**
   * Клон одного выделения.
   * Возвращает { sel, root, pairs: [[orig, clone]], shadow: Map<clone, html>, warnings }.
   */
  const cloneSelection = sel => {
    const base = document.baseURI;
    const warnings = [];
    const root = sel.el.cloneNode(true);
    const origs = [sel.el, ...sel.el.querySelectorAll('*')];
    const clones = [root, ...root.querySelectorAll('*')];
    if (origs.length !== clones.length) warnings.push('Структура клона отличается от оригинала (custom elements?)');

    const pairs = [];
    const toRemove = [];
    const shadow = new Map();
    let rootClone = root;
    const n = Math.min(origs.length, clones.length);
    for (let i = 0; i < n; i++) {
      const orig = origs[i];
      let clone = clones[i];
      if (sel.excluded.has(orig)) toRemove.push(clone);
      if (EG.isExcluded(sel, orig)) continue;
      SERVICE_ATTRS.forEach(a => clone.removeAttribute(a));
      fixUrls(clone, base);
      fixFormState(orig, clone);
      const replaced = fixCanvas(orig, clone);
      if (replaced !== clone) {
        if (clone === rootClone) rootClone = replaced;
        clone = replaced;
      }
      const sh = shadowHtml(orig);
      if (sh != null) shadow.set(clone, sh);
      pairs.push([orig, clone]);
    }
    toRemove.forEach(c => c.remove());
    return { sel, root: rootClone, pairs, shadow, warnings };
  };

  /** Неглубокая копия элемента только с «контекстными» атрибутами. */
  const shallowContext = el => {
    const copy = document.createElement(el.tagName.toLowerCase());
    for (const a of el.attributes) {
      if (CONTEXT_ATTRS.test(a.name)) copy.setAttribute(a.name, a.value);
    }
    const style = copy.getAttribute('style');
    if (style && style.includes('url(')) copy.setAttribute('style', P.rewriteCssUrls(style, document.baseURI));
    return copy;
  };

  /**
   * Цепочка предков (без html/body) вокруг клона, чтобы селекторы вида
   * `.parent .child` продолжали работать. Возвращает { outer, ancestors }.
   */
  const wrapWithContext = (part, enabled) => {
    const ancestors = [];
    let outer = part.root;
    if (!enabled) return { outer, ancestors };
    for (let p = part.sel.el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      ancestors.push(p);
      const copy = shallowContext(p);
      copy.appendChild(outer);
      outer = copy;
    }
    return { outer, ancestors };
  };

  /** Атрибуты для <html> и <body> экспортируемого документа. */
  const docAttrs = el => {
    if (!el) return '';
    return [...el.attributes]
      .filter(a => CONTEXT_ATTRS.test(a.name))
      .map(a => ` ${a.name}="${P.escapeAttr(a.value)}"`)
      .join('');
  };

  /* ------------------------------ сериализация ------------------------------ */

  const attrsString = el =>
    [...el.attributes].map(a => (a.value === '' ? ` ${a.name}` : ` ${a.name}="${P.escapeAttr(a.value)}"`)).join('');

  const openTag = el => `<${el.tagName.toLowerCase()}${attrsString(el)}>`;
  const closeTag = el => `</${el.tagName.toLowerCase()}>`;

  const shadowTemplate = (el, shadow) =>
    shadow && shadow.has(el) ? `<template shadowrootmode="open">${shadow.get(el)}</template>` : '';

  /** Сериализация «как есть» (без изменения пробелов). */
  const serializeInline = (node, shadow) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentNode;
      if (parent && parent.nodeType === 1 && /^(script|style|xmp)$/i.test(parent.tagName)) return node.data;
      return P.escapeHtml(node.data);
    }
    if (node.nodeType === Node.COMMENT_NODE) return `<!--${node.data}-->`;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    if (VOID.has(tag)) return openTag(node);
    let inner = shadowTemplate(node, shadow);
    if (tag === 'template') inner += node.innerHTML;
    else for (const child of node.childNodes) inner += serializeInline(child, shadow);
    return openTag(node) + inner + closeTag(node);
  };

  /** Сериализация с отступами. Смешанный контент (текст + теги) не переформатируется. */
  const serializePretty = (node, shadow, depth = 0) => {
    const pad = '  '.repeat(depth);
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.data.replace(/\s+/g, ' ').trim();
      return t ? pad + P.escapeHtml(t) : '';
    }
    if (node.nodeType === Node.COMMENT_NODE) return `${pad}<!--${node.data}-->`;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    if (VOID.has(tag)) return pad + openTag(node);
    const sh = shadowTemplate(node, shadow);
    if (RAW.has(tag) || tag === 'template') return pad + serializeInline(node, shadow);

    const kids = [...node.childNodes].filter(c => c.nodeType !== Node.TEXT_NODE || c.data.trim());
    const hasElements = kids.some(c => c.nodeType === Node.ELEMENT_NODE);
    const hasText = kids.some(c => c.nodeType === Node.TEXT_NODE);
    if (!hasElements && !sh) {
      const text = kids.map(c => serializeInline(c, shadow)).join('').replace(/\s+/g, ' ').trim();
      return pad + openTag(node) + text + closeTag(node);
    }
    if (hasText && !sh) {
      // смешанный инлайн-контент: пробелы значимы, оставляем как есть
      const inner = [...node.childNodes].map(c => serializeInline(c, shadow)).join('').replace(/\s+/g, ' ').trim();
      return pad + openTag(node) + inner + closeTag(node);
    }
    const lines = [pad + openTag(node)];
    if (sh) lines.push(`${pad}  ${sh}`);
    kids.forEach(c => {
      const s = serializePretty(c, shadow, depth + 1);
      if (s) lines.push(s);
    });
    lines.push(pad + closeTag(node));
    return lines.join('\n');
  };

  const serialize = (node, shadow, pretty) => (pretty ? serializePretty(node, shadow) : serializeInline(node, shadow));

  EG.html = { cloneSelection, wrapWithContext, docAttrs, serialize };
})();
