// node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
require('../parse.js');
const { parseAsset, bugcrowd, intigriti, hackerone, yeswehack } = globalThis.PrivateScope;
const v = (t, ty) => parseAsset(t, ty).map((e) => `${e.kind} ${e.value}`);
const cases = [
  ['*.tesla.com', ['wildcard *.tesla.com']],
  ['https://*.Example.com/*', ['wildcard *.example.com']],
  ['\\*.example.com', ['wildcard *.example.com']],
  ['api-*.example.com', ['wildcard api-*.example.com']],
  ['example.*', ['wildcard example.*']],
  ['*.a.com,*.b.com', ['wildcard *.a.com', 'wildcard *.b.com']],
  ['www.example.com', ['url https://www.example.com']],
  ['http://example.com/', ['url https://example.com']],
  ['http://example.com:8080', ['url http://example.com:8080']],
  ['https://example.com/App/Login?x=1', ['url https://example.com/App/Login?x=1']],
  ['https://vpn.example.com/*', ['url https://vpn.example.com']],
  ['Main site (www.example.com)', ['url https://www.example.com']],
  ['1.2.3.4', ['url https://1.2.3.4']],
  ['10.0.0.0/24', ['other 10.0.0.0/24']],
  ['a.com, 10.0.0.0/24', ['url https://a.com', 'other 10.0.0.0/24']],
  ['1.2.3.4 - 1.2.3.20', ['other 1.2.3.4 - 1.2.3.20']],
  ['github.com', ['url https://github.com']],
  ['https://github.com/Shopify/*', ['other https://github.com/Shopify/*']],
  ['https://www.d.(fr|co.uk|com.tr)/', ['url https://www.d.fr', 'url https://www.d.co.uk', 'url https://www.d.com.tr']],
  ['*.skin.club (all subdomains, API endpoints)', ['wildcard *.skin.club']],
  ['co.uk', ['other co.uk']],
  ['Products (for the full list please visit https://a.com/policy)', ['other Products (for the full list please visit https://a.com/policy)']],
  ['https://docs.google.com/spreadsheets/d/1/edit#gid=1', ['other https://docs.google.com/spreadsheets/d/1/edit#gid=1']],
  ['Node.js', ['other Node.js']],
  ['Everything except blog.example.com', ['other Everything except blog.example.com']],
  ['https://play.google.com/store/apps/details?id=com.x', ['other https://play.google.com/store/apps/details?id=com.x']],
  ['https://[it | fr | …].lv.com', ['url https://it.lv.com', 'url https://fr.lv.com', 'other https://[it | fr | …].lv.com']],
  ['Tesla mobile app', ['other Tesla mobile app']],
];
for (const [input, want] of cases) test(input, () => assert.deepEqual(v(input), want));
test('app package by type', () => assert.deepEqual(v('com.vuitton.android', 'GOOGLE_PLAY_APP_ID'), ['other com.vuitton.android']));
test('hackerone not eligible is out of scope', () => {
  const r = hackerone('x', [{ asset_type: 'URL', asset_identifier: 'a.com', eligible_for_submission: false }]);
  assert.deepEqual([r.urls, r.outOfScope], [[], ['https://a.com']]);
});
test('bugcrowd keeps the wildcard name over its root link', () => {
  const r = bugcrowd({ data: { brief: { name: 'x' }, scope: [{ inScope: true, targets: [{ name: '*.a.com', uri: 'https://a.com' }] }, { inScope: false, targets: [{ name: 'b.com' }] }] } });
  assert.deepEqual([r.wildcards, r.urls, r.outOfScope], [['*.a.com'], [], ['https://b.com']]);
});
test('intigriti uses the newest version, groups and tier 5', () => {
  const a = (name, bountyTierId) => ({ name, bountyTierId, typeId: 1 });
  const r = intigriti({ name: 'x', assetsCollection: [
    { createdAt: 9, content: { assetsAndGroups: [a('new.com', 2), { name: 'g', assets: [a('out.com', 5), a('*.in.com', 1)] }] } },
    { createdAt: 1, content: { assetsAndGroups: [a('old.com', 2)] } }] });
  assert.deepEqual([r.wildcards, r.urls, r.outOfScope], [['*.in.com'], ['https://new.com'], ['https://out.com']]);
});
test('yeswehack', () => {
  const r = yeswehack({ title: 'x', scopes: [{ scope: 'a.com', scope_type: 'web-application' }], out_of_scope: ['*.b.com'] });
  assert.deepEqual([r.urls, r.outOfScope], [['https://a.com'], ['*.b.com']]);
});
const h1 = (...rows) => hackerone('x', rows.map(([asset_identifier, eligible_for_submission]) => ({ asset_type: 'URL', asset_identifier, eligible_for_submission })));
test('listed both in and out counts as out', () => {
  const r = h1(['a.com', true], ['https://A.com/', false], ['*.b.com', true], ['*.b.com', false]);
  assert.deepEqual([r.urls, r.wildcards, r.outOfScope], [[], [], ['https://a.com', '*.b.com']]);
});
test('specific in-scope target survives a broad excluded wildcard', () => {
  assert.deepEqual(h1(['app.a.com', true], ['*.a.com', false]).urls, ['https://app.a.com']);
});
test('reports exclusions inside in-scope wildcards', () => {
  const r = h1(['*.a.com', true], ['blog.a.com', false], ['*.dev.a.com', false], ['nota.com', false], ['some text', false]);
  assert.deepEqual(r.insideWildcards, ['https://blog.a.com', '*.dev.a.com']);
});
test('blacked-out targets are counted, not listed', () => {
  const r = h1(['█████', true], ['███', false], ['a.com', true]);
  assert.deepEqual([r.urls, r.other, r.outOfScope, r.hidden], [['https://a.com'], [], [], 2]);
});
test('intigriti reads domain lines from the written out-of-scope section', () => {
  const r = intigriti({ name: 'x', assetsCollection: [{ createdAt: 1, content: { assetsAndGroups: [{ name: '*.a.com', bountyTierId: 2, typeId: 7 }] } }],
    outOfScopes: [{ createdAt: 1, content: { content: '- old.a.com' } }, { createdAt: 2, content: { content: '#### Domains\n* blog.a.com\n- `*.dev.a.com` (test)\n- \\*.x.a.com\n- Reports about www.a.com without impact\n- Node.js\n- https://kb.intigriti.com/en/1' } }] });
  assert.deepEqual([r.wildcards, r.outOfScope, r.insideWildcards.length], [['*.a.com'], ['https://blog.a.com', '*.dev.a.com', '*.x.a.com'], 3]);
});
