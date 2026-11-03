const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('/workspace/personal-workbench/static/app.js', 'utf8');
const match = source.match(/function hermesFrameDocumentReady\(frame\) \{[\s\S]*?\n  \}/);
assert.ok(match, 'hermesFrameDocumentReady must remain extractable from app.js');
const context = { window: { location: { origin: 'https://workbench.test' } }, URL };
vm.runInNewContext(`this.hermesFrameDocumentReady = ${match[0]}`, context);
const ready = context.hermesFrameDocumentReady;

function frame(url, readyState = 'complete', contentType = 'text/html', body = {}) {
  return {
    contentDocument: { readyState, contentType, body, getElementById: id => ['messages', 'composerWrap'].includes(id) ? {} : null },
    contentWindow: { location: { href: url } },
  };
}

test('accepts normal root and rewritten session Hermes documents', () => {
  assert.equal(ready(frame('https://workbench.test/hermes/')), true);
  assert.equal(ready(frame('https://workbench.test/hermes/session/abc?session_id=1')), true);
});

test('rejects loading documents', () => {
  assert.equal(ready(frame('https://workbench.test/hermes/', 'loading')), false);
});

test('rejects a null contentDocument', () => {
  assert.equal(ready({ contentDocument: null, contentWindow: {} }), false);
});

test('converts SecurityError-like access failures to false', () => {
  const hostile = {};
  Object.defineProperty(hostile, 'contentDocument', {
    get() { throw new Error('SecurityError'); },
  });
  assert.equal(ready(hostile), false);
});

test('rejects about:blank even if it has an HTML document', () => {
  assert.equal(ready(frame('about:blank')), false);
});

test('rejects an external origin', () => {
  assert.equal(ready(frame('https://evil.test/hermes/')), false);
});

test('rejects JSON content and non-Hermes paths', () => {
  assert.equal(ready(frame('https://workbench.test/hermes/api', 'complete', 'application/json')), false);
  assert.equal(ready(frame('https://workbench.test/app/', 'complete', 'text/html')), false);
});

test('rejects an offline HTML fallback without the native UI', () => {
  const offline = frame('https://workbench.test/hermes/session/abc');
  offline.contentDocument.getElementById = () => null;
  assert.equal(ready(offline), false);
});
