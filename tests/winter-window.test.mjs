import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import describe from "../frontend/noida-weather.js";

const read = file=>readFileSync(new URL("../frontend/"+file,import.meta.url),"utf8");
const now=Date.now();
const input={time:Math.floor(now/1000),temperature_2m:12,weather_code:0,is_day:1,visibility:8000};
test("Noida conditions and incomplete or stale data",()=>{
    for(const [extra,expected] of [[{},"day"],[{visibility:75},"fog"],[{is_day:0},"night"],
        [{temperature_2m:3},"cold"],[{weather_code:63},"rain"],[{weather_code:3},"cloudy"]]){
        assert.equal(describe({current:{...input,...extra}},now).sky,expected);
    }
    assert.equal(describe({current:input,daily:{sunset:[input.time+120]}},now).sky,"sunset");
    assert.equal(describe({current:input},now+3601000),null);
    assert.equal(describe({current:{...input,temperature_2m:null}},now),null);
    assert.doesNotMatch(describe({current:{...input,visibility:null}},now).details,/Visibility/);
});
test("Weather runs only after an awake response and stops on sleep",async()=>{
    const events={},card={dataset:{},querySelector:()=>({})};
    let calls=0;
    vm.runInNewContext(read("noida-weather.js"),{
        window:{addEventListener:(name,cb)=>events[name]=cb},
        document:{documentElement:{dataset:{}},getElementById:()=>card,addEventListener(){}},
        AbortController,setTimeout,clearTimeout,setInterval(){},
        fetch:async()=>{calls++;return {ok:true,json:async()=>({current:input})}}
    });
    const signal=detail=>events["tracker-availability"]({detail});
    assert.equal(calls,0);
    signal(false);assert.equal(calls,0);
    signal(true);await new Promise(resolve=>setImmediate(resolve));
    assert.equal(card.dataset.sky,"day");
    signal(true);assert.equal(calls,1);
    signal(false);assert.equal(card.dataset.sky,"neutral");
});
test("Sleep themes switch at midnight IST and respect a removed event",()=>{
    const window={NoidaApiConfig:{baseUrl:""}};
    const element={append(){},style:{}};
    vm.runInNewContext(read("sleep.js"),{
        window,document:{createElement:()=>element,getElementById:()=>element,addEventListener(){}},
        URLSearchParams,location:{hostname:"noidabus.netlify.app"},navigator:{userAgent:"desktop"},
        setInterval(){},AbortSignal,fetch:()=>new Promise(()=>{})
    });
    const events=[
        {id:"christmas-2026",start:"2026-12-17",end:"2026-12-27"},
        {id:"new-year-2027",start:"2026-12-31",end:"2027-01-02T00:00:00+05:30"}
    ];
    const at=date=>window.sleepEventFor(events,Date.parse(date+"T00:00:00+05:30"))?.id;
    assert.equal(at("2026-12-23"),undefined);
    assert.equal(at("2026-12-24"),"christmas-2026");
    assert.equal(at("2026-12-25"),"christmas-2026");
    assert.equal(at("2026-12-26"),"new-year-2027");
    assert.equal(at("2027-01-01"),"new-year-2027");
    assert.equal(at("2027-01-02"),undefined);
    events.pop();
    assert.equal(at("2026-12-26"),undefined);
});

test("All three versions are available on noidabustt previews only, never on production",()=>{
    const {previewSeason}=vm.runInNewContext(read("christmas.js")+";module.exports",{
        module:{exports:{}},URLSearchParams
    });
    for(const mode of ["normal","christmas","newyear"]){
        const query="?"+mode+"=preview";
        assert.equal(previewSeason("deploy-preview-83--noidabustt.netlify.app",query),mode);
        assert.equal(previewSeason("noidabustt.netlify.app",query),null);
        assert.equal(previewSeason("noidabus.netlify.app",query),null);
    }
    assert.equal(previewSeason("deploy-preview-83--noidabustt.netlify.app",""),null);
});
