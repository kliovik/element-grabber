/*
 * Рамки подсветки (overlay) и режим выделения элементов на странице.
 */
(function () {
  'use strict';
  const EG = globalThis.__EG__;

  /* ------------------------------- overlay ------------------------------- */

  const overlay = {
    layer: null,
    hoverBox: null,
    hoverLabel: null,
    hoverEl: null,
    hoverKind: 'pick',
    selectedBoxes: [],
    raf: 0,
  };

  const makeBox = cls => {
    const box = document.createElement('div');
    box.className = `eg-box ${cls || ''}`;
    box.style.display = 'none';
    overlay.layer.appendChild(box);
    return box;
  };

  const place = (box, el) => {
    if (!el || !el.isConnected) {
      box.style.display = 'none';
      return null;
    }
    const r = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${Math.max(r.width, 1)}px`;
    box.style.height = `${Math.max(r.height, 1)}px`;
    return r;
  };

  const placeLabel = (el, r) => {
    const label = overlay.hoverLabel;
    if (!r) {
      label.style.display = 'none';
      return;
    }
    label.textContent = '';
    label.append(EG.describe(el, 4));
    const dim = document.createElement('span');
    dim.className = 'dim';
    dim.textContent = `  ${Math.round(r.width)}×${Math.round(r.height)}`;
    label.append(dim);
    label.style.display = 'block';
    const top = r.top > 22 ? r.top - 22 : Math.min(r.bottom + 2, window.innerHeight - 20);
    label.style.top = `${top}px`;
    label.style.left = `${Math.max(0, Math.min(r.left, window.innerWidth - 200))}px`;
  };

  overlay.init = layer => {
    overlay.layer = layer;
    overlay.hoverBox = makeBox();
    overlay.hoverLabel = document.createElement('div');
    overlay.hoverLabel.className = 'eg-label';
    overlay.hoverLabel.style.display = 'none';
    layer.appendChild(overlay.hoverLabel);
    window.addEventListener('scroll', overlay.schedule, true);
    window.addEventListener('resize', overlay.schedule, true);
    EG.onChange(overlay.schedule);
  };

  overlay.update = () => {
    overlay.raf = 0;
    if (!overlay.layer) return;
    // рамки выделений
    const sels = EG.state.selections;
    while (overlay.selectedBoxes.length < sels.length) overlay.selectedBoxes.push(makeBox('eg-selected'));
    overlay.selectedBoxes.forEach((box, i) => place(box, sels[i] && sels[i].el));
    // рамка наведения
    overlay.hoverBox.className = `eg-box ${overlay.hoverKind === 'tree' ? 'eg-tree-hover' : ''}`;
    const r = place(overlay.hoverBox, overlay.hoverEl);
    placeLabel(overlay.hoverEl, r);
  };

  overlay.schedule = () => {
    if (!overlay.raf) overlay.raf = requestAnimationFrame(overlay.update);
  };

  overlay.showHover = (el, kind = 'pick') => {
    overlay.hoverEl = el;
    overlay.hoverKind = kind;
    overlay.schedule();
  };

  overlay.hideHover = () => overlay.showHover(null);

  overlay.destroy = () => {
    window.removeEventListener('scroll', overlay.schedule, true);
    window.removeEventListener('resize', overlay.schedule, true);
  };

  EG.overlay = overlay;

  /* -------------------------------- picker ------------------------------- */

  const picker = { active: false, el: null, trail: [] };

  const isOurs = e => EG.ui && e.composedPath().includes(EG.ui.host);

  const pickable = el =>
    el && el.nodeType === 1 && el !== document.documentElement && el !== (EG.ui && EG.ui.host);

  const setHover = el => {
    picker.el = el;
    overlay.showHover(el, 'pick');
  };

  const choose = (el, additive) => {
    if (!pickable(el)) return;
    if (additive) {
      if (EG.state.selections.some(s => s.el === el)) EG.removeSelection(el);
      else EG.addSelection(el);
    } else {
      EG.setSelections([el]);
      picker.stop();
    }
  };

  const onMove = e => {
    if (isOurs(e)) {
      overlay.hideHover();
      return;
    }
    const el = e.target;
    if (el !== picker.el && pickable(el)) {
      picker.trail = [];
      setHover(el);
    }
  };

  // Гасим взаимодействие со страницей, пока идёт выбор
  const block = e => {
    if (isOurs(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };

  const onClick = e => {
    if (isOurs(e)) return;
    block(e);
    choose(picker.el || e.target, e.shiftKey || e.ctrlKey || e.metaKey);
  };

  const onKey = e => {
    if (isOurs(e)) return;
    const el = picker.el;
    switch (e.key) {
      case 'Escape':
        picker.stop();
        break;
      case 'ArrowUp':
        if (el && pickable(el.parentElement)) {
          picker.trail.push(el);
          picker.el = el.parentElement;
          overlay.showHover(picker.el);
        }
        break;
      case 'ArrowDown': {
        const next = picker.trail.pop() || (el && el.firstElementChild);
        if (next) {
          picker.el = next;
          overlay.showHover(next);
        }
        break;
      }
      case 'Enter':
        if (el) choose(el, e.shiftKey || e.ctrlKey || e.metaKey);
        break;
      default:
        return;
    }
    block(e);
  };

  const BLOCKED = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'touchstart', 'touchend'];

  picker.start = () => {
    if (picker.active) return;
    picker.active = true;
    EG.state.picking = true;
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    BLOCKED.forEach(t => window.addEventListener(t, block, true));
    document.documentElement.style.setProperty('cursor', 'crosshair', 'important');
    EG.emit();
  };

  picker.stop = () => {
    if (!picker.active) return;
    picker.active = false;
    EG.state.picking = false;
    picker.el = null;
    picker.trail = [];
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    BLOCKED.forEach(t => window.removeEventListener(t, block, true));
    document.documentElement.style.removeProperty('cursor');
    overlay.hideHover();
    EG.emit();
  };

  picker.toggle = () => (picker.active ? picker.stop() : picker.start());

  EG.picker = picker;
})();
