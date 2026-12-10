/*
 * HTML-дерево выделения в панели: уточнение границ.
 *  - крошки предков: клик — расширить границу до предка;
 *  - узлы поддерева: клик по тегу — сделать узел новой границей,
 *    чекбокс — исключить узел (и его поддерево) из результата;
 *  - наведение подсвечивает узел на странице.
 */
(function () {
  'use strict';
  const EG = globalThis.__EG__;
  const MAX_CHILDREN = 300;
  const MAX_CRUMBS = 6;

  const h = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };

  const span = (cls, text) => h('span', cls, text);

  /** Разметка открывающего тега: <div id="x" class="a b"> + превью текста. */
  const tagLabel = el => {
    const wrap = span('eg-tag');
    wrap.append('<', span('t', el.tagName.toLowerCase()));
    for (const name of ['id', 'class', 'href', 'src', 'type', 'name', 'role']) {
      const v = el.getAttribute(name);
      if (v == null || v === '') continue;
      const short = v.length > 40 ? `${v.slice(0, 40)}…` : v;
      wrap.append(' ', span('a', name), '="', span('v', short), '"');
    }
    wrap.append('>');
    if (!el.firstElementChild) {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) wrap.append(' ', span('txt', text.length > 50 ? `${text.slice(0, 50)}…` : text));
    }
    wrap.title = EG.describe(el, 10);
    return wrap;
  };

  const hoverable = (node, el) => {
    node.addEventListener('mouseenter', () => EG.overlay.showHover(el, 'tree'));
    node.addEventListener('mouseleave', () => EG.overlay.hideHover());
  };

  const renderCrumbs = sel => {
    const box = h('div', 'eg-crumbs');
    const chain = [];
    for (let p = sel.el.parentElement; p && p !== document.documentElement; p = p.parentElement) chain.unshift(p);
    if (!chain.length) {
      box.append(span('eg-crumb-sep', 'нет предков'));
      return box;
    }
    const shown = chain.slice(-MAX_CRUMBS);
    if (chain.length > shown.length) box.append(span('eg-crumb-sep', '… ›'));
    shown.forEach((anc, i) => {
      const btn = h('button', 'eg-crumb', EG.describe(anc, 2));
      btn.title = 'Расширить границу до этого предка';
      btn.addEventListener('click', () => {
        sel.expanded = sel.expanded || new Set();
        // раскрыть путь до старой границы, чтобы её было видно
        for (let p = sel.el.parentElement; p && p !== anc.parentElement; p = p.parentElement) sel.expanded.add(p);
        EG.moveBoundary(sel, anc);
      });
      hoverable(btn, anc);
      box.append(btn);
      if (i < shown.length - 1) box.append(span('eg-crumb-sep', '›'));
    });
    return box;
  };

  const renderNode = (sel, el, depth, container, parentExcluded) => {
    const isRoot = el === sel.el;
    const excluded = parentExcluded || sel.excluded.has(el);
    const row = h('div', `eg-node${isRoot ? ' root' : ''}${excluded ? ' excluded' : ''}`);
    row.style.paddingLeft = `${4 + depth * 14}px`;

    const hasKids = el.children.length > 0;
    const open = sel.expanded.has(el);
    const twisty = h('button', 'eg-twisty', hasKids ? (open ? '▾' : '▸') : '');
    if (hasKids) {
      twisty.addEventListener('click', () => {
        if (open) sel.expanded.delete(el);
        else sel.expanded.add(el);
        EG.emit();
      });
    }
    row.append(twisty);

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !excluded;
    cb.disabled = isRoot || parentExcluded;
    cb.title = isRoot ? 'Граница выделения' : 'Включить в результат';
    cb.addEventListener('change', () => EG.toggleExcluded(sel, el));
    row.append(cb);

    const label = tagLabel(el);
    if (!isRoot) {
      label.title = `${label.title}\nКлик — сделать границей выделения`;
      label.addEventListener('click', () => EG.moveBoundary(sel, el));
    }
    row.append(label);
    hoverable(row, el);
    container.append(row);

    if (hasKids && open) {
      const kids = [...el.children];
      kids.slice(0, MAX_CHILDREN).forEach(kid => renderNode(sel, kid, depth + 1, container, excluded));
      if (kids.length > MAX_CHILDREN) {
        const more = h('div', 'eg-node', `… ещё ${kids.length - MAX_CHILDREN}`);
        more.style.paddingLeft = `${4 + (depth + 1) * 14}px`;
        container.append(more);
      }
    }
  };

  /** Карточка одного выделения: заголовок, крошки, дерево. */
  const render = sel => {
    if (!sel.expanded) sel.expanded = new Set();
    sel.expanded.add(sel.el);

    const card = h('div', 'eg-sel');
    const head = h('div', 'eg-sel-head');
    const name = span('name', EG.describe(sel.el, 4));
    const r = sel.el.getBoundingClientRect();
    name.title = `${EG.describe(sel.el, 20)}  ${Math.round(r.width)}×${Math.round(r.height)}`;
    head.append(name);

    const scrollBtn = h('button', 'eg-icon-btn', '◎');
    scrollBtn.title = 'Показать на странице';
    scrollBtn.addEventListener('click', () => sel.el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    const removeBtn = h('button', 'eg-icon-btn', '✕');
    removeBtn.title = 'Убрать выделение';
    removeBtn.addEventListener('click', () => EG.removeSelection(sel.el));
    head.append(scrollBtn, removeBtn);
    hoverable(head, sel.el);

    const tree = h('div', 'eg-tree');
    renderNode(sel, sel.el, 0, tree, false);
    card.append(head, renderCrumbs(sel), tree);
    return card;
  };

  EG.tree = { render };
})();
