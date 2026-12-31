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

test('10-second cycle stays aligned even when requests take variable time', () => {
    let now = 12000;
    const p = create(10000, () => now, () => 0.4);
    assert.equal(now + p.delay(), 14000);
    now = 14500;
    assert.equal(now + p.delay(), 24000);
    now = 26600;
    assert.equal(now + p.delay(), 34000);
    now = 34000;
    assert.equal(now + p.delay(), 44000);
});

test('aligned clients spread network I/O and honor pressure and cooldown', () => {
    let now = 21000;
    const a = create(10000, () => now, () => 0.2);
    const b = create(10000, () => now, () => 0.8);
    assert.equal(now + a.delay(), 22000);
    assert.equal(now + b.delay(), 28000);
    a.observe(response(200, {'X-Tracker-Poll-After': '30'}));
    assert.equal(a.delay(), 30000);
    a.observe(response(200, {'X-Tracker-Poll-After': '45'}));
    assert.equal(a.delay(), 45000);
    a.observe(response(200));
    assert.equal(now + a.delay(), 22000);
    a.observe(response(429, {'Retry-After': '90'}));
    assert.ok(a.delay() >= a.remaining());
    assert.equal((now + a.delay()) % 10000, 2000);
});

test('high-demand notice is clear, retryable, and not shown for an unknown outage', () => {
    const overload = describeFailure(responseError(429, null), {retained:true, retryMs:30000});
    assert.match(overload.message, /experiencing high demand right now/);
    assert.match(overload.message, /Please try again in a little while/);
    assert.match(overload.message, /last known positions, not live GPS/);
    assert.match(overload.message, /retry automatically in about 30 seconds/);
    assert.match(describeFailure(responseError(503, null)).message, /temporarily unavailable/);
    assert.doesNotMatch(describeFailure(responseError(503, null)).message, /high demand/);
    assert.doesNotMatch(describeFailure(responseError(503, {detail:{code:'expired'}})).message, /high demand/);
});

test('hide at 60 minutes, restore on a new fix, never refresh old coordinates with request time', () => {
    const { busVisible, busVisibilityDeadline } = globalThis.NoidaTrafficPolling;
    const now = 1796532000000;
    assert.ok(busVisible({gps_fix_time:now/1000-3599}, now));
    assert.equal(busVisible({gps_fix_time:now/1000-3600}, now), false);
    assert.equal(busVisible({gps_fix_time:now/1000-7200,gps_age_seconds:0}, now), false);
    assert.ok(busVisible({gps_fix_time:now/1000}, now));
    const b = {gps_age_seconds:3590,snapshot_age_seconds:5};
    b._visibilityDeadline = busVisibilityDeadline(b, now);
    assert.ok(busVisible(b, now+4999));
    assert.equal(busVisible({...b,data_stale:true}, now+5000), false);
    assert.equal(busVisible({gps_age_seconds:3599,snapshot_age_seconds:1}, now), false);
});

test('five-second web polling stays staggered and preserves server backpressure', () => {
    let now = 21000;
    const p = create(5000, () => now, () => 0.4);
    assert.equal(now + p.delay(), 22000);
    now = 22500;
    assert.equal(now + p.delay(), 27000);
    p.observe(response(200, {'X-Tracker-Poll-After': '45'}));
    assert.equal(p.delay(), 45000);
    p.observe(response(200));
    assert.equal(now + p.delay(), 27000);
    p.observe(response(429, {'Retry-After': '30'}));
    assert.ok(p.delay() >= p.remaining());
});

test('nearby location always renders independently of route enrichment and geocoding', () => {
    const {busPlaceLabel} = globalThis.NoidaTrafficPolling;
    const bus = {latitude:28.60226,longitude:77.44936,enrichment_status:'pending'};
    const landmarks = [{name:'Mapped stop',latitude:28.602,longitude:77.450}];
    assert.equal(busPlaceLabel(bus,landmarks),'Near Mapped stop');
    assert.equal(busPlaceLabel({...bus,nearby_place:'Nearby location being resolved'},landmarks),'Near Mapped stop');
    assert.equal(busPlaceLabel({...bus,nearby_place:'Near Actual stop'},landmarks),'Near Actual stop');
    assert.equal(busPlaceLabel({...bus,nearby_place:'Greater Noida West',nearby_place_source:'area_fallback'},landmarks),'Near Mapped stop');
    assert.equal(busPlaceLabel(bus,[]),'Greater Noida West (approx.)');
    assert.equal(busPlaceLabel({latitude:28.4,longitude:77.6},[]),'GPS 28.40000, 77.60000');
    assert.equal(busPlaceLabel(bus,landmarks,'Near Cached stop'),'Near Cached stop');
    assert.equal(busPlaceLabel({...bus,nearby_place_source:"gps_depot",nearby_place:"At Sector 90 Depot"},landmarks,"Near Sector 137"),"At Sector 90 Depot");
    assert.equal(busPlaceLabel({...bus,nearby_place_source:"gps_stop",nearby_place:"Stopped at Pari Chowk"},landmarks,"Near Cached stop"),"Stopped at Pari Chowk");
    assert.equal(busPlaceLabel({latitude:null,longitude:null}), 'GPS location unavailable');
});
