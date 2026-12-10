/* Стили панели и рамок подсветки (применяются внутри Shadow DOM через adoptedStyleSheets). */
(function () {
  'use strict';
  globalThis.__EG__.panelCss = `
:host { all: initial; }
* { box-sizing: border-box; }

/* ---------- рамки на странице ---------- */
.eg-box {
  position: fixed; pointer-events: none; z-index: 2147483646;
  border: 2px solid #2f80ed; background: rgba(47, 128, 237, .12); border-radius: 2px;
}
.eg-box.eg-selected { border-color: #27ae60; background: rgba(39, 174, 96, .10); }
.eg-box.eg-tree-hover { border-color: #f2994a; background: rgba(242, 153, 74, .18); border-style: dashed; }
.eg-label {
  position: fixed; pointer-events: none; z-index: 2147483647;
  font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: #1f2937; color: #fff; padding: 2px 6px; border-radius: 3px; white-space: nowrap;
  max-width: 60vw; overflow: hidden; text-overflow: ellipsis;
}
.eg-label .dim { color: #9ca3af; }

/* ---------- панель ---------- */
.eg-panel {
  position: fixed; top: 16px; right: 16px; z-index: 2147483647;
  width: 460px; max-width: calc(100vw - 32px); height: min(78vh, 760px);
  display: flex; flex-direction: column;
  background: #ffffff; color: #1f2937; border: 1px solid #d1d5db; border-radius: 10px;
  box-shadow: 0 12px 40px rgba(0,0,0,.25);
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  overflow: hidden;
}
.eg-panel.eg-collapsed { height: auto; }
.eg-panel.eg-collapsed .eg-body { display: none; }

.eg-header {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  background: #1f2937; color: #fff; cursor: move; user-select: none;
}
.eg-header .title { font-weight: 600; flex: 1; }
.eg-icon-btn {
  all: unset; cursor: pointer; width: 22px; height: 22px; text-align: center; line-height: 22px;
  border-radius: 4px; color: #d1d5db; font-size: 14px;
}
.eg-icon-btn:hover { background: rgba(255,255,255,.15); color: #fff; }

.eg-body { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.eg-toolbar { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 10px; border-bottom: 1px solid #e5e7eb; }
.eg-btn {
  all: unset; cursor: pointer; padding: 5px 10px; border-radius: 6px; font-size: 12.5px;
  background: #f3f4f6; color: #1f2937; border: 1px solid #d1d5db; white-space: nowrap;
}
.eg-btn:hover { background: #e5e7eb; }
.eg-btn.primary { background: #2f80ed; border-color: #2f80ed; color: #fff; }
.eg-btn.primary:hover { background: #1c6fd8; }
.eg-btn.active { background: #27ae60; border-color: #27ae60; color: #fff; }
.eg-btn[disabled] { opacity: .5; pointer-events: none; }

.eg-hint { padding: 6px 10px; background: #fffbeb; color: #92400e; font-size: 12px; border-bottom: 1px solid #fde68a; }
.eg-hint kbd { font: 11px ui-monospace, monospace; background: #fff; border: 1px solid #e5e7eb; border-radius: 3px; padding: 0 3px; }

.eg-scroll { flex: 1; overflow: auto; min-height: 0; }
.eg-section { padding: 8px 10px; border-bottom: 1px solid #e5e7eb; }
.eg-section h4 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #6b7280; }
.eg-empty { color: #6b7280; font-size: 12.5px; }

/* выделение + дерево */
.eg-sel { border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 8px; overflow: hidden; }
.eg-sel-head { display: flex; align-items: center; gap: 6px; padding: 5px 8px; background: #f9fafb; border-bottom: 1px solid #e5e7eb; }
.eg-sel-head .name { flex: 1; font: 12px ui-monospace, monospace; color: #065f46; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eg-sel-head .eg-icon-btn { color: #6b7280; }
.eg-sel-head .eg-icon-btn:hover { background: #e5e7eb; color: #111827; }
.eg-crumbs { display: flex; flex-wrap: wrap; gap: 2px; padding: 4px 8px; font: 11px ui-monospace, monospace; border-bottom: 1px dashed #e5e7eb; }
.eg-crumb { all: unset; cursor: pointer; color: #2f80ed; padding: 0 3px; border-radius: 3px; }
.eg-crumb:hover { background: #eff6ff; }
.eg-crumb-sep { color: #9ca3af; }
.eg-tree { padding: 4px 0; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; max-height: 260px; overflow: auto; }
.eg-node { display: flex; align-items: center; gap: 3px; padding: 0 8px 0 0; white-space: nowrap; }
.eg-node:hover { background: #fff7ed; }
.eg-node.root { background: #ecfdf5; }
.eg-node.excluded .eg-tag { text-decoration: line-through; opacity: .45; }
.eg-twisty { all: unset; cursor: pointer; width: 14px; text-align: center; color: #6b7280; flex: none; }
.eg-node input { margin: 0; flex: none; }
.eg-tag { cursor: pointer; overflow: hidden; text-overflow: ellipsis; }
.eg-tag .t { color: #881280; }
.eg-tag .a { color: #994500; }
.eg-tag .v { color: #1a1aa6; }
.eg-tag .txt { color: #6b7280; }

/* опции */
.eg-options { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; font-size: 12.5px; }
.eg-options label { display: flex; align-items: center; gap: 5px; cursor: pointer; }
.eg-options .full { grid-column: 1 / -1; }

/* результат */
.eg-tabs { display: flex; gap: 2px; padding: 0 10px; border-bottom: 1px solid #e5e7eb; }
.eg-tab { all: unset; cursor: pointer; padding: 6px 10px; font-size: 12.5px; color: #6b7280; border-bottom: 2px solid transparent; }
.eg-tab.active { color: #1f2937; border-bottom-color: #2f80ed; font-weight: 600; }
.eg-tab .count { color: #9ca3af; font-weight: 400; }
.eg-output {
  display: block; width: 100%; height: 240px; resize: vertical; border: 0; outline: 0; padding: 8px 10px;
  font: 11.5px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #111827; background: #f9fafb;
  white-space: pre; overflow: auto; tab-size: 2;
}
.eg-out-actions { display: flex; gap: 6px; padding: 8px 10px; flex-wrap: wrap; }
.eg-status { padding: 6px 10px; font-size: 12px; color: #374151; border-top: 1px solid #e5e7eb; background: #f9fafb; min-height: 28px; }
.eg-status.error { color: #b91c1c; background: #fef2f2; }
`;
})();
