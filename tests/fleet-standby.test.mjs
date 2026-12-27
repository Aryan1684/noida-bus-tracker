import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import worker from "../ops/fleet-standby/worker.mjs";

const script = fs.readFileSync(new URL("../frontend/api-config.js", import.meta.url),"utf8");
function config(fetch) {
    const window = {};
    vm.runInNewContext(script, {
        window, fetch, location:new URL("https://noidabus.netlify.app/"), URL, Response,
        AbortController, setTimeout, clearTimeout
    });
    return window.NoidaApiConfig;
}

test("read-only standby on network errors and gateways, then retry primary on next poll", async () => {
    for (const mode of ["offline", 502, 503, 504]) {
        const calls = [];
        const api = config(async (url, opts) => {
            calls.push([url,opts]);
            if (calls.length === 1) {
                if (mode === "offline") throw new TypeError("network");
                return Response.json({}, {status:mode});
            }
            if (calls.length === 2) return Response.json({
                mode:"gps-only",feed_state:"available",
                buses:[{bus_id:"A",gps_fix_time:Date.now()/1000,latitude:28,longitude:77}]
            });
            return Response.json({buses:[]});
        });
        const path = "/api/buses/nearby?lat=28&lon=77&radius=5";
        assert.equal((await api.fetchFleet(api.baseUrl + path)).ok,true);
        assert.equal((await api.fetchFleet(api.baseUrl + path)).ok,true);
        assert.deepEqual(calls.map(c => c[0]),[api.baseUrl+path,"https://noida-bus-tracker.vercel.app/api/gps-backup",api.baseUrl+path]);
        assert.equal(calls[1][1].credentials,"omit");
    }
});

test("no replay for writes, maintenance, throttling or other endpoints", async () => {
    for (const [path,opts,status,body] of [
        ["/api/buses",{},503,{maintenance:true}], ["/api/buses",{},429,{}],
        ["/api/admin/fleet",{},502,{}], ["/api/buses",{method:"POST"},502,{}],
        ["/api/buses",{headers:{authorization:"test"}},502,{}], ["/api/buses",{},403,{}]
    ]) {
        let calls = 0;
        const api = config(async () => { calls++; return Response.json(body,{status}); });
        await api.fetchFleet(api.baseUrl+path,opts);
        assert.equal(calls,1);
    }
});

test("standby only forwards validated coordinates to one fixed processing origin", async t => {
    const env = {WEB_ORIGINS:"https://site.example",PROCESSING_ORIGIN:"https://processor.example",STANDBY_READ_TOKEN:"x".repeat(40)};
    const call = (path, method="GET", origin=env.WEB_ORIGINS) => worker.fetch(
        new Request("https://backup.example"+path,{method, headers:{origin,authorization:"ignore"}}),env);
    const send = t.mock.method(globalThis,"fetch",async (url,opts) => {
        assert.equal(String(url),"https://processor.example/api/buses/nearby?lat=28&lon=77&radius=5");
        assert.equal(opts.redirect,"manual");
        assert.equal(opts.headers.authorization,undefined);
        assert.equal(opts.headers["x-tracker-worker-token"],env.STANDBY_READ_TOKEN);
        return Response.json({buses:[]},{headers:{"set-cookie":"private"}});
    });
    assert.equal((await call("/api/admin/fleet")).status,403);
    assert.equal((await call("/api/buses","POST")).status,403);
    assert.equal((await call("/api/buses","GET","https://bad.example")).status,403);
    assert.equal((await call("/api/buses/nearby?lat=0&lon=0&radius=999")).status,400);
    const response = await call("/api/buses/nearby?lat=28&lon=77&radius=5&foo=ignore");
    assert.equal(response.status,200);
    assert.equal(response.headers.get("set-cookie"),null);
    assert.equal(send.mock.callCount(),1);
});
