import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../frontend/', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');
const globalRules = read('_headers').split('\n\n')[0];
const policy = globalRules.match(/Content-Security-Policy: (.+)/)?.[1] || '';

test('all public pages inherit browser protections and allow user-initiated location', () => {
  assert.ok(globalRules.startsWith('/*\n'));
  for (const rule of ['X-Content-Type-Options: nosniff', 'Referrer-Policy: strict-origin-when-cross-origin',
    'Permissions-Policy: geolocation=(self)', 'X-Frame-Options: SAMEORIGIN', "object-src 'none'", "script-src 'self'"]) {
    assert.ok(globalRules.includes(rule), rule);
  }
  const allowed = new Set(['/', '/index', '/index.html', '/simple', '/simple.html']);
  const protectedPaths = new Set(['/admin','/admin.html']);
  const lines=read('_headers').split('\n');
  let path;
  for (const line of lines) {
    if (line.startsWith('/')) path=line.trim();
    if (!line.includes('frame-ancestors')) continue;
    const expected=allowed.has(path) ? "'self' https://hereabouts-greaternoida.netlify.app" : "'self'";
    assert.equal(line.match(/frame-ancestors ([^;]+)/)[1].trim(),expected,path);
    allowed.delete(path);
    protectedPaths.delete(path);
  }
  assert.equal(allowed.size+protectedPaths.size,0);
  assert.doesNotMatch(policy.match(/script-src [^;]+/)[0], /unsafe-inline|unsafe-eval/);
});

test('executable scripts are external and CDN assets have matching policy and integrity checks', () => {
  const integrity = new Map();
  for (const name of readdirSync(root).filter(n => n.endsWith('.html'))) {
    const html = read(name);
    for (const [,attrs] of html.matchAll(/<script\b([^>]*)>/gi)) {
      assert.match(attrs, /\bsrc=|type="application\/ld\+json"/, name);
    }
    for (const [tag,url] of html.matchAll(/<(?:link|script)\b[^>]*?(?:href|src)="(https:\/\/[^"]+\.(?:css|js))"[^>]*>/gi)) {
      assert.ok(policy.includes(url), name+' '+url);
      assert.match(tag, /crossorigin="anonymous"/);
      const hash = tag.match(/integrity="(sha384-[A-Za-z0-9+/]{64})"/)?.[1];
      assert.ok(hash, name+' '+url);
      if (integrity.has(url)) assert.equal(integrity.get(url),hash);
      integrity.set(url,hash);
    }
  }
  const fallback = read('fleet-view.mjs');
  for (const [kind,ext] of [['link','css'],['script','js']]) {
    const url = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.'+ext;
    assert.ok(fallback.includes(url));
    assert.ok(fallback.includes(kind+'.integrity = "'+integrity.get(url)+'"'));
    assert.ok(fallback.includes(kind+'.crossOrigin = "anonymous"'));
  }
});
