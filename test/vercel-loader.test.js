// Guards against two production-only failures that the rest of the suite cannot see.
//
// 1. Vercel's function loader cannot require() an ES-module-only package. Node 22+ allows it, so a
//    dependency that quietly goes ESM-only passes every other test here and then crashes on deploy
//    (this happened with sanitize-html -> htmlparser2 12). We import the real entry points in a child
//    process with that Node feature switched off, which is what the Vercel loader behaves like.
// 2. The sanitizer sits under a parser override (see package.json "overrides"). These inputs are the
//    shapes from sanitize-html's published advisories; if an upgrade or override reintroduces a bypass
//    they stop being neutralised.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { sanitizeContent } from '../server/sanitize.js';

const root = path.resolve(import.meta.dirname, '..');

test('server entry points load without require(esm) (Vercel loader behaviour)', () => {
  const files = [
    'server/sanitize.js', 'server/importer.js', 'server/errors.js', 'server/passwords.js', 'server/permissions.js',
    'server/tokens.js', 'server/services/auth.js', 'server/app.js', 'server/db.js', 'server/seed.js', 'api/index.js',
  ];
  const urls = files.map((f) => pathToFileURL(path.join(root, f)).href);
  const script = `
    const urls = JSON.parse(process.argv[1]);
    for (const u of urls) {
      try { await import(u); } catch (e) { console.log('FAIL ' + u + ' ' + (e.code || '') + ' ' + e.message.split('\\n')[0]); process.exit(1); }
    }
    console.log('OK');`;
  const r = spawnSync(
    process.execPath,
    ['--no-experimental-require-module', '--input-type=module', '-e', script, JSON.stringify(urls)],
    { encoding: 'utf8', cwd: root },
  );
  assert.equal(r.status, 0, `child failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /OK/);
});

// No disallowed tag, event handler or script URL may survive. Allowed tag names mirror server/sanitize.js.
const ALLOWED = 'p|br|h1|h2|h3|strong|b|em|i|u|s|ul|ol|li|blockquote|code|pre|hr|a';
const rawDisallowedTag = new RegExp(`<(?!/?(?:${ALLOWED})(?:[\\s/>]))`, 'i');

test('sanitizer neutralises advisory-style payloads', () => {
  const attacks = [
    '<textarea></textarea/><img src=x onerror=alert(1)>',
    '<textarea>&lt;/textarea&gt;<img src=x onerror=alert(1)></textarea>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
    '<div><noscript></div><img src=x onerror=alert(1)></noscript>',
    '<svg><animate attributeName=href values=javascript:alert(1) /></svg>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<form action="javascript:alert(1)"><button formaction="javascript:alert(1)">x</button></form>',
    '<video poster="javascript:alert(1)"></video><object data="javascript:alert(1)"></object>',
    '<meta http-equiv=refresh content="0;url=javascript:alert(1)">',
    '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
    '<p onclick="alert(1)">x</p>',
  ];
  for (const input of attacks) {
    const out = sanitizeContent(input);
    assert.ok(!rawDisallowedTag.test(out), `disallowed tag survived: ${input} -> ${out}`);
    assert.ok(!/<[^>]*\son\w+\s*=/i.test(out), `event handler survived: ${input} -> ${out}`);
    assert.ok(!/href="\s*(javascript|data|vbscript):/i.test(out), `script URL survived: ${input} -> ${out}`);
  }
});

test('sanitizer keeps legitimate formatting and text intact', () => {
  const ok = '<h2>Title</h2><ul><li><strong>a</strong> <em>b</em> <u>c</u></li></ul><p>x &lt; y &amp; z</p><pre><code>1 &lt; 2</code></pre>';
  assert.equal(sanitizeContent(ok), ok);
});
