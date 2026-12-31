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

test("visibility thresholds and combined weather effects",()=>{
    const weather=extra=>describe({current:{...input,...extra}},now);
    for (const [visibility,fog] of [[0,"dense"],[299,"dense"],[300,"light"],[1000,"light"],[1001,""],[null,""]])
        assert.equal(weather({visibility}).fog,fog);
    const mix=weather({visibility:120,temperature_2m:4,weather_code:63,is_day:0});
    assert.equal(mix.fog,"dense");
    assert.ok(mix.rain && mix.frost && mix.night);
    assert.equal(weather({temperature_2m:5}).frost,false);
    assert.equal(weather({weather_code:75}).rain,false);
    const day={current:input,daily:{sunrise:[input.time-30000],sunset:[input.time+15]}};
    assert.equal(describe(day,now).night,false);
    assert.equal(describe(day,now+16000).night,true);
});

test("download options replace the welcome notice",()=>{
    const home=read("index.html");
    const dialog=home.match(/<dialog id="androidDownload"[\s\S]*?<\/dialog>/)[0];
    assert.doesNotMatch(home,/Namaste|PhonePe Appstore <span>Coming/i);
    for(const cls of ["phonepe-store","store-link"]) {
        const section=cls==="store-link"?dialog:home;
        assert.ok(section.includes('class="'+cls+'" href="https://indusapp.store/4uc8170l"'));
    }
    assert.equal(home.match(/src="assets\/phonepe-appstore.png"/g)?.length,2);
    assert.match(dialog,/data-beta-download href="\/downloads\/noida-bus-tracker-install\.apk"/);
    assert.match(dialog,/<button disabled[^>]*><span>Google Play Store/);
    assert.match(dialog,/Continue to web tracker/);
});

test("Drizzle, light rain, rain and heavy rain increase in intensity",()=>{
    const values=[0,51,61,63,65].map(weather_code=>{
        const data=describe({current:{...input,weather_code,wind_speed_10m:15}},now);
        assert.equal(data.wind,15);
        return data.intensity;
    });
    assert.equal(values[0],0);
    assert.ok(values.slice(1).every((value,i)=>value>values[i]));
});

test("Only thunderstorm observations trigger lightning, even at the same rainfall intensity",()=>{
    for (const weather_code of [0,51,63,65,82,95,96,99]) {
        const data=describe({current:{...input,weather_code}},now);
        assert.equal(data.storm,[95,96,99].includes(weather_code));
        if (data.storm) assert.ok(data.rain && data.title.includes("Thunderstorms"));
    }
});

test("reported fog survives conflicting or absent visibility, haze alone stays unlabelled",()=>{
    const weather=extra=>describe({current:{...input,...extra}},now);
    for (const weather_code of [45,48]) {
        for (const visibility of [null,1600,8000]) {
            const data=weather({weather_code,visibility});
            assert.equal(data.fog,"light");
            assert.match(data.title,/Light fog/);
        }
        assert.equal(weather({weather_code,visibility:150}).fog,"dense");
    }
    const low=weather({visibility:1800});
    assert.equal(low.fog,"");
    assert.ok(low.haze>weather({visibility:6000}).haze);
    assert.ok(low.haze<weather({visibility:700}).haze);
    assert.equal(weather({visibility:null}).haze,0);
});

test("cloud, precipitation and wind can change independently of fog and hour",()=>{
    const weather=extra=>describe({current:{...input,wind_speed_10m:20,...extra}},now);
    const mixed=weather({weather_code:45,precipitation:.2,wind_direction_10m:90});
    assert.ok(mixed.fog && mixed.rain);
    assert.match(mixed.title,/Light fog · Rain/);
    assert.equal(mixed.crosswind,20);
    assert.equal(weather({wind_direction_10m:270}).crosswind,-20);
    assert.equal(weather({wind_direction_10m:null}).crosswind,0);
    assert.ok(weather({weather_code:63,precipitation:3}).intensity>weather({weather_code:63}).intensity);
    assert.equal(weather({weather_code:75,precipitation:3}).rain,false);
    assert.equal(weather({is_day:0,cloud_cover:95}).cloud,95);
    assert.equal(weather({weather_code:3}).cloud,90);
});

test("simulated fog is labelled on the deploy preview and ignored on the public site",()=>{
    function page(hostname) {
        const card={dataset:{},querySelector:()=>({})};
        vm.runInNewContext(read("noida-weather.js"),{
            location:{hostname,search:"?weather=dense"},URLSearchParams,
            window:{addEventListener(){}},
            document:{documentElement:{dataset:{}},getElementById:()=>card,addEventListener(){}},
            setInterval(){}
        });
        return card;
    }
    const preview=page("deploy-preview-12--noidabus.netlify.app");
    assert.equal(preview.dataset.fog,"dense");
    assert.match(preview.textContent,/Simulated conditions/);
    assert.equal(page("noidabus.netlify.app").dataset.fog,undefined);
});
