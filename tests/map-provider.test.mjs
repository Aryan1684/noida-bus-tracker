import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source = readFileSync(new URL("../frontend/map-provider.js", import.meta.url), "utf8");
function setup(backup = "", active_provider = "") {
    const storage = new Map();
    const context = {URL, AbortController, setTimeout, clearTimeout, NoidaApiConfig:{baseUrl:"https://example.invalid"}, fetch:async()=>({ok:true,json:async()=>({standby_browser_key:backup,active_provider})}),localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}};
    vm.runInNewContext(source,context);
    return context.NoidaMapProvider;
}
test("primary remains default and no standby is exposed unless configured",async()=>{
    const provider=setup();
    assert.equal((await provider.choose("primary")).key,"primary");
    assert.equal((await provider.choose("primary")).backup,"");
});
test("raster URL placeholders remain intact",()=>{
    const provider=setup();
    assert.equal(provider.withKey("https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=old&x=1","new"),"https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=new&x=1");
});
test("vector switches only once on an eligible provider error",async()=>{
    const provider=setup("secondary"), handlers={}, urls=[];
    const map={on:(event,cb)=>handlers[event]=cb,setStyle:(url)=>urls.push(url)};
    const url="https://api.maptiler.com/maps/streets-v2/style.json?key=primary";
    provider.vector(map,url,await provider.choose("primary"));
    handlers.error({error:{status:403,url:"https://other.invalid/data"}});
    assert.equal(urls.length,0);
    handlers.error({error:{status:403,url}});
    handlers.error({error:{status:429,url}});
    assert.equal(urls.length,1);
    assert.match(urls[0],/key=secondary$/);
    assert.equal((await provider.choose("primary")).key,"secondary");
});
test("raster switches once after repeated errors",async()=>{
    const provider=setup("secondary"), handlers={}, urls=[];
    const layer={on:(event,cb)=>{handlers[event]=cb;return layer},setUrl:url=>urls.push(url)};
    await provider.leaflet(layer,"https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=primary");
    handlers.tileerror();handlers.tileerror();
    assert.equal(urls.length,0);
    handlers.tileerror();await new Promise(resolve=>setTimeout(resolve,10));
    handlers.tileerror();assert.equal(urls.length,1);
    assert.match(urls[0],/key=secondary$/);
});

test("explicit secondary migration starts on secondary without rotating",async()=>{
    const provider=setup("secondary","secondary"), handlers={}, urls=[];
    const layer={on:(event,cb)=>{handlers[event]=cb;return layer},setUrl:url=>urls.push(url),addTo:()=>urls.push("added")};
    await provider.leaflet(layer,"https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=primary",{});
    assert.match(urls[0],/key=secondary$/); assert.equal(urls[1],"added");
    assert.equal((await provider.choose("primary")).backup,"");
});

test("a deployment without a browser key can still draw the street map", async () => {
    const calls = [];
    const layer = {options:{},setUrl:url=>calls.push(url),addTo:()=>calls.push("added")};
    await setup().leaflet(layer,"https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=",{});
    assert.deepEqual(calls,["https://tile.openstreetmap.org/{z}/{x}/{y}.png","added"]);
    assert.equal((await setup("from-config").choose("")).key,"from-config");
});
