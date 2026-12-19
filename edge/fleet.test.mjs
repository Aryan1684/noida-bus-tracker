import test from "node:test";
import assert from "node:assert/strict";
import worker from "./fleet.mjs";

test("only anonymous, fresh public fleet responses enter the short cache", async t => {
    const old = globalThis.caches;
    t.after(()=>{ globalThis.caches = old; });
    const entries = new Map();
    globalThis.caches = {default: {
        async match(key) {return entries.get(key.url)?.clone();},
        async put(key, entry) {entries.set(key.url, entry);}
    }};
    let code = 200, stale = false;
    const fetchMock = t.mock.method(globalThis,"fetch",async (url, init)=>{
        assert.equal(url, "https://noida-bus-tracker.onrender.com/api/buses");
        assert.equal(init.headers, undefined);
        return Response.json({feed_state:"available",buses:[{snapshot_stale:stale}]},{status:code});
    });
    const get = (path="/api/buses",headers={})=>worker.fetch(new Request("https://edge.example"+path,{headers}),{},{waitUntil(){}});
    for(const path of ["/api/admin","/api/buses?lat=28","/api/buses/nearby"]) assert.equal((await get(path)).status,400);
    assert.equal((await get(undefined, {Cookie:"session=test"})).status,400);
    assert.equal(fetchMock.mock.callCount(),0);
    code=503;
    assert.equal((await get()).status,503);
    code=200;stale=true;
    await get();
    assert.equal(entries.size,0);
    stale=false;
    assert.equal((await get()).headers.get("cache-control"),"no-store");
    assert.equal(entries.size,1);
    assert.equal([...entries.values()][0].headers.get("cache-control"),"public, max-age=5");
    await get();
    assert.equal(fetchMock.mock.callCount(),3);
});
