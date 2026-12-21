import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = '.vercel/output';
const config = JSON.parse(await readFile(`${root}/config.json`, 'utf8'));
assert(config.routes.some((route) => route.handle === 'filesystem'), 'Static aliases need filesystem handling.');
for (const page of ['1', '12', '3']) {
    const alias = await readFile(`${root}/static/${page}.html`);
    const original = await readFile(`${root}/static/${page}/index.html`);
    assert.deepEqual(alias, original, `${page}.html must be an exact generated alias.`);
}
const isr = JSON.parse(await readFile(`${root}/functions/_isr.prerender-config.json`, 'utf8'));
assert(isr.bypassToken && isr.expiration === 300);
const destination = path => config.routes.find(route => route.src && new RegExp(route.src).test(path))?.dest;
for (const path of ['/', '/index.html', '/gallery', '/gallery/']) {
    assert(destination(path)?.startsWith('/_isr?'), `${path} must use ISR.`);
}
for (const path of ['/admin', '/api/admin/publish', '/api/admin/preview', '/api/admin/posts', '/media/example-id', '/_image',
    '/api/admin/gallery', '/api/admin/gallery/prepare', '/gallery-poster/example-id']) {
    assert(destination(path) === '_render', `${path} must reach the server renderer.`);
}
console.log('Vercel output preserves legacy HTML aliases, ISR and live admin/media routing.');
