import test from 'node:test';
import assert from 'node:assert/strict';
import '../frontend/traffic-polling.js';

const create = globalThis.NoidaTrafficPolling.createPollPolicy;
const response = (status, headers = {}) => ({status, ok: status >= 200 && status < 300, headers: {get: key => headers[key] ?? null}});

test('normal polling, pressure hint and recovery', () => {
    const p = create(45000, () => 0, () => 0);
    assert.equal(p.delay(), 45000);
    p.observe(response(200, {'X-Tracker-Poll-After': '90'}));
    assert.equal(p.delay(), 90000);
    assert.equal(p.enrichmentDelay(), 90000);
    p.observe(response(200));
    assert.equal(p.delay(), 45000);
    assert.equal(p.enrichmentDelay(), 5000);
});

test('overload honors retry-after, backs off and recovers', () => {
    let now = 0;
    const p = create(30000, () => now, () => 0);
    assert.equal(p.observe(response(429, {'Retry-After': '180'})), false);
    assert.equal(p.remaining(), 180000);
    now = 180000;
    assert.equal(p.remaining(), 0);
    p.observe(response(503));
    assert.equal(p.remaining(), 120000);
    p.observe(response(200));
    assert.equal(p.remaining(), 0);
    assert.equal(p.delay(), 30000);
});

test('jitter and malformed pressure headers are safe', () => {
    const p = create(45000, () => 0, () => .5);
    p.observe(response(200, {'X-Tracker-Poll-After': 'invalid'}));
    assert.equal(p.delay(), 47500);
    p.fail('invalid');
    assert.equal(p.remaining(), 92500);
    assert.equal(p.enrichmentDelay(), 93500);
});
