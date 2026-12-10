/*
 * Чистые функции без зависимостей от DOM.
 * Подключаются в страницу как content script (globalThis.__EG__.pure)
 * и в node-тестах (module.exports).
 */
(function (root) {
  'use strict';

  // Псевдоклассы, зависящие от состояния/взаимодействия: el.matches() для них
  // почти всегда false, поэтому при проверке применимости правила их убираем.
  const STATE_PSEUDO = new Set([
    'hover', 'active', 'focus', 'focus-visible', 'focus-within', 'visited',
    'target', 'target-within', 'user-invalid', 'user-valid', 'autofill',
    '-webkit-autofill', 'fullscreen', 'modal', 'popover-open', 'open', 'closed',
    'picture-in-picture', 'playing', 'paused', 'seeking', 'buffering', 'muted',
    'volume-locked', 'current', 'past', 'future', 'drop', 'local-link',
  ]);

  // Устаревший синтаксис псевдоэлементов с одним двоеточием.
  const LEGACY_PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

  const COMBINATOR_OR_EDGE = /[\s>+~(,]/;

  /** Пропускает строку в кавычках, возвращает индекс после закрывающей кавычки. */
  const skipString = (s, i) => {
    const q = s[i];
    i++;
    while (i < s.length && s[i] !== q) {
      if (s[i] === '\\') i++;
      i++;
    }
    return i + 1;
  };

  /** Разбивает список селекторов по запятым верхнего уровня. */
  const splitSelectorList = selector => {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < selector.length; i++) {
      const c = selector[i];
      if (c === '"' || c === "'") {
        i = skipString(selector, i) - 1;
      } else if (c === '\\') {
        i++;
      } else if (c === '(' || c === '[') {
        depth++;
      } else if (c === ')' || c === ']') {
        depth--;
      } else if (c === ',' && depth === 0) {
        parts.push(selector.slice(start, i).trim());
        start = i + 1;
      }
    }
    parts.push(selector.slice(start).trim());
    return parts.filter(Boolean);
  };

  /**
   * Убирает из селектора псевдоэлементы (::before, :after, ::-webkit-...) и
   * «состояния» (:hover, :focus ...) на верхнем уровне, чтобы проверить
   * применимость правила к элементу через el.matches().
   * Если составной селектор становится пустым — подставляет '*'.
   */
  const stripPseudo = selector => {
    let out = '';
    let i = 0;
    const s = selector;
    while (i < s.length) {
      const c = s[i];
      if (c === '"' || c === "'") {
        const end = skipString(s, i);
        out += s.slice(i, end);
        i = end;
        continue;
      }
      if (c === '\\') {
        out += s.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (c === '[') {
        // атрибутный селектор копируем целиком
        let j = i + 1;
        while (j < s.length && s[j] !== ']') {
          if (s[j] === '"' || s[j] === "'") j = skipString(s, j);
          else j++;
        }
        out += s.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (c === ':') {
        const isElement = s[i + 1] === ':';
        let j = i + (isElement ? 2 : 1);
        const nameStart = j;
        while (j < s.length && /[\w-]/.test(s[j])) j++;
        const name = s.slice(nameStart, j).toLowerCase();
        // аргумент в скобках
        if (s[j] === '(') {
          let depth = 0;
          for (; j < s.length; j++) {
            if (s[j] === '"' || s[j] === "'") {
              j = skipString(s, j) - 1;
              continue;
            }
            if (s[j] === '(') depth++;
            else if (s[j] === ')') {
              depth--;
              if (depth === 0) {
                j++;
                break;
              }
            }
          }
        }
        const remove =
          isElement || LEGACY_PSEUDO_ELEMENTS.has(name) || STATE_PSEUDO.has(name) || name.startsWith('-');
        if (remove) {
          const prev = out.length ? out[out.length - 1] : ' ';
          const next = j < s.length ? s[j] : ' ';
          if (COMBINATOR_OR_EDGE.test(prev) && (COMBINATOR_OR_EDGE.test(next) || next === ')' || next === ':')) {
            // следующий за ним может быть тоже удаляемым псевдо — '*' безопасен в любом случае
            out += '*';
          }
        } else {
          out += s.slice(i, j);
        }
        i = j;
        continue;
      }
      out += c;
      i++;
    }
    return out.replace(/\*\*+/g, '*').trim() || '*';
  };

  const SKIP_URL = /^(data:|blob:|about:|javascript:|mailto:|tel:|#)/i;

  /** Делает URL абсолютным относительно base. */
  const absolutizeUrl = (url, base) => {
    if (url == null) return url;
    const trimmed = String(url).trim();
    if (!trimmed || SKIP_URL.test(trimmed)) return trimmed;
    try {
      return new URL(trimmed, base).href;
    } catch (e) {
      return trimmed;
    }
  };

  /** Абсолютизирует все url(...) внутри CSS-текста. */
  const rewriteCssUrls = (text, base) =>
    text.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/g, (m, q, url) => {
      const abs = absolutizeUrl(url, base);
      return `url("${abs.replace(/"/g, '\\"')}")`;
    });

  /** Абсолютизирует значение srcset ("a.png 1x, b.png 2x"). */
  const absolutizeSrcset = (srcset, base) =>
    srcset
      .split(',')
      .map(part => {
        const trimmed = part.trim();
        if (!trimmed) return '';
        const [url, ...rest] = trimmed.split(/\s+/);
        return [absolutizeUrl(url, base), ...rest].join(' ');
      })
      .filter(Boolean)
      .join(', ');

  /** Имена CSS-переменных, на которые ссылается текст через var(--x). */
  const collectVarRefs = cssText => {
    const out = new Set();
    const re = /var\(\s*(--[\w-]+)/g;
    let m;
    while ((m = re.exec(cssText))) out.add(m[1]);
    return out;
  };

  /** Список имён из computed animation-name ("a, b" / "none"). */
  const splitNameList = value =>
    String(value || '')
      .split(',')
      .map(s => s.trim().replace(/^["']|["']$/g, ''))
      .filter(s => s && s !== 'none');

  /** Нормализованные имена семейств шрифтов из font-family. */
  const fontFamilies = value => splitNameList(value).map(s => s.toLowerCase());

  /**
   * Простое форматирование CSS-текста: перенос после { ; } с отступами.
   * Строки и скобки (url(...), селекторы :is(...)) не трогаются.
   */
  const formatCss = text => {
    let out = '';
    let indent = 0;
    let depth = 0; // глубина круглых скобок
    let line = '';
    const pad = () => '  '.repeat(indent);
    const flush = () => {
      const t = line.trim();
      if (t) out += pad() + t + '\n';
      line = '';
    };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"' || c === "'") {
        const end = skipString(text, i);
        line += text.slice(i, end);
        i = end - 1;
        continue;
      }
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (depth > 0) {
        line += c;
        continue;
      }
      if (c === '{') {
        line = line.trim() + ' {';
        flush();
        indent++;
      } else if (c === ';') {
        line += ';';
        flush();
      } else if (c === '}') {
        flush();
        indent = Math.max(0, indent - 1);
        out += pad() + '}\n';
      } else if (c === '\n') {
        line += ' ';
      } else {
        line += c;
      }
    }
    flush();
    return out.replace(/\}\n(?=[^\s}])/g, '}\n\n').trim() + '\n';
  };

  const escapeHtml = s =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const escapeAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

  /**
   * Приводит исходник функции (Function.prototype.toString) к выражению,
   * которое можно передать в addEventListener.
   */
  const toFunctionExpression = source => {
    const s = String(source).trim();
    if (/\{\s*\[native code\]\s*\}$/.test(s)) return null;
    if (/^(async\s+)?function\b/.test(s)) return s;
    if (/^class\b/.test(s)) return null;
    // стрелочные функции: "x => ...", "(a, b) => ...", "async (e) => ..."
    if (/^(async\s+)?(\([^)]*\)|[\w$]+)\s*=>/.test(s)) return s;
    if (/^(async\s+)?\(/.test(s) && /=>/.test(s)) return s;
    // метод объекта/класса: "onClick(e) { ... }", "async handle() {...}", "*gen() {}", "get x() {}"
    const m = /^(async\s+)?(\*\s*)?(?:get\s+|set\s+)?(\[[^\]]*\]|[\w$]+)\s*\(/.exec(s);
    if (m) {
      const rest = s.slice(m[0].length - 1);
      return `${m[1] || ''}function${m[2] ? '*' : ''} ${/^[\w$]+$/.test(m[3]) ? m[3] : ''}${rest}`;
    }
    return s;
  };

  const pure = {
    splitSelectorList,
    stripPseudo,
    absolutizeUrl,
    absolutizeSrcset,
    rewriteCssUrls,
    collectVarRefs,
    splitNameList,
    fontFamilies,
    formatCss,
    escapeHtml,
    escapeAttr,
    toFunctionExpression,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = pure;
  } else {
    root.__EG__ = root.__EG__ || {};
    root.__EG__.pure = pure;
  }
})(globalThis);
