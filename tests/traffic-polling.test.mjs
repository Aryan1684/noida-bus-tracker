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

const { responseError, describeFailure, shouldFallback } = globalThis.NoidaTrafficPolling;

test('distinguish overload, GPS warming/expiry, maintenance and generic server failures', () => {
    const cases = [
        [429, {detail:{code:'traffic_busy'}}, 'traffic_busy'],
        [503, {detail:{code:'warming'}}, 'warming'],
        [503, {detail:{code:'expired'}}, 'expired'],
        [503, {detail:{code:'available'}}, 'gps_unavailable'],
        [503, {maintenance:true, message:'maintenance'}, 'maintenance'],
        [503, null, 'server_unavailable'],
        [500, {detail:'internal exception with secret'}, 'server_unavailable'],
        [400, {}, 'invalid_request'],
        [404, {}, 'endpoint_unavailable'],
    ];
    for (const [status, body, expected] of cases) {
        const err = responseError(status, body);
        const result = describeFailure(err, {retained:true,retryMs:90000});
        assert.equal(result.code, expected);
        assert.match(result.message, /last known positions, not live GPS/);
        assert.match(result.message, /90 seconds/);
        assert.doesNotMatch(result.message, /secret/);
        assert.equal(shouldFallback(err), expected === 'endpoint_unavailable');
    }
});

test('network, timeout, malformed JSON and no previous results have safe explanations', () => {
    const timeout = new Error(); timeout.name = 'TimeoutError';
    assert.equal(describeFailure(timeout).code, 'timeout');
    assert.equal(describeFailure(new TypeError(), {online:false}).code, 'offline');
    assert.equal(describeFailure(new TypeError()).code, 'connection');
    assert.equal(describeFailure(new SyntaxError()).code, 'invalid_response');
    assert.match(describeFailure(responseError(429, null)).message, /not available yet/);
    assert.equal(shouldFallback(timeout), false);
});
