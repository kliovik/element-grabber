const test = require('node:test');
const assert = require('node:assert/strict');
const pure = require('../lib/pure.js');

test('splitSelectorList: учитывает скобки и строки', () => {
  assert.deepEqual(pure.splitSelectorList('a, b > c'), ['a', 'b > c']);
  assert.deepEqual(pure.splitSelectorList(':is(a, b) .x, [data-x="1,2"]'), [':is(a, b) .x', '[data-x="1,2"]']);
  assert.deepEqual(pure.splitSelectorList('.a\\,b, c'), ['.a\\,b', 'c']);
});

test('stripPseudo: убирает псевдоэлементы и состояния', () => {
  assert.equal(pure.stripPseudo('a:hover'), 'a');
  assert.equal(pure.stripPseudo('.btn::before'), '.btn');
  assert.equal(pure.stripPseudo('.btn:after'), '.btn');
  assert.equal(pure.stripPseudo('.card:hover .title'), '.card .title');
  assert.equal(pure.stripPseudo(':hover'), '*');
  assert.equal(pure.stripPseudo('.x ::before'), '.x *');
  assert.equal(pure.stripPseudo('.x > :focus-visible'), '.x > *');
  assert.equal(pure.stripPseudo('a::before:hover'), 'a');
  assert.equal(pure.stripPseudo('input::-webkit-input-placeholder'), 'input');
  assert.equal(pure.stripPseudo('li:nth-child(2n+1)'), 'li:nth-child(2n+1)');
  assert.equal(pure.stripPseudo('a:not(.x)'), 'a:not(.x)');
  assert.equal(pure.stripPseudo('[data-a=":hover"]'), '[data-a=":hover"]');
  assert.equal(pure.stripPseudo(':root'), ':root');
});

test('absolutizeUrl / srcset / rewriteCssUrls', () => {
  const base = 'https://ex.com/css/main.css';
  assert.equal(pure.absolutizeUrl('../img/a.png', base), 'https://ex.com/img/a.png');
  assert.equal(pure.absolutizeUrl('data:image/png;base64,xx', base), 'data:image/png;base64,xx');
  assert.equal(pure.absolutizeUrl('#frag', base), '#frag');
  assert.equal(pure.absolutizeSrcset('a.png 1x, b.png 2x', 'https://ex.com/p/'), 'https://ex.com/p/a.png 1x, https://ex.com/p/b.png 2x');
  assert.equal(
    pure.rewriteCssUrls(".a{background:url('../i.png')} .b{background:url(x.svg)}", base),
    '.a{background:url("https://ex.com/i.png")} .b{background:url("https://ex.com/css/x.svg")}',
  );
});

test('collectVarRefs / splitNameList / fontFamilies', () => {
  assert.deepEqual([...pure.collectVarRefs('color: var(--a); margin: var( --b-c , 1px)')], ['--a', '--b-c']);
  assert.deepEqual(pure.splitNameList('none'), []);
  assert.deepEqual(pure.splitNameList('spin, "fade"'), ['spin', 'fade']);
  assert.deepEqual(pure.fontFamilies('"Open Sans", Arial, sans-serif'), ['open sans', 'arial', 'sans-serif']);
});

test('formatCss', () => {
  const out = pure.formatCss('.a { color: red; background: url("a;b.png"); } @media (max-width: 10px) { .b { top: 0; } }');
  assert.equal(
    out,
    '.a {\n  color: red;\n  background: url("a;b.png");\n}\n\n@media (max-width: 10px) {\n  .b {\n    top: 0;\n  }\n}\n',
  );
});

test('toFunctionExpression', () => {
  assert.equal(pure.toFunctionExpression('function (e) { x() }'), 'function (e) { x() }');
  assert.equal(pure.toFunctionExpression('e => x(e)'), 'e => x(e)');
  assert.equal(pure.toFunctionExpression('(a, b) => {}'), '(a, b) => {}');
  assert.equal(pure.toFunctionExpression('async (e) => {}'), 'async (e) => {}');
  assert.equal(pure.toFunctionExpression('onClick(e) { go(); }'), 'function onClick(e) { go(); }');
  assert.equal(pure.toFunctionExpression('async handle() {}'), 'async function handle() {}');
  assert.equal(pure.toFunctionExpression('function () { [native code] }'), null);
});
