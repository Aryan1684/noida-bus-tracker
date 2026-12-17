(function(){
  "use strict";
  const newPath="/downloads/noida-bus-tracker-install.apk";
  const byId=id=>document.getElementById(id);
  function migrationRelease(data){
    const v=String(data?.version||"").split(".").map(Number);
    const newer=v.length===3&&(v[0]>2||v[0]===2&&(v[1]>1||v[1]===1&&v[2]>15));
    return data && newer && /^\d+\.\d+\.\d+$/.test(data.version) && Number.isSafeInteger(data.bytes) && data.bytes>0 && data.bytes<150000000 && /^[a-f0-9]{64}$/.test(data.sha256) && data.apk_path===newPath && data.signing_migration_from==="2.1.15" && /^[a-f0-9]{64}$/.test(data.signer_sha256||"") && data.signer_sha256!=="7247b1f38950ea2d5bc290e0e1b577c591932ac373fb5bd97058301952cc1a3e";
  }
  async function check(){
    byId("pending").hidden=false;byId("ready").hidden=true;byId("releaseStatus").textContent="Checking the available release…";byId("apkLink").removeAttribute("href");
    try{
      const r=await fetch("/downloads/android.json",{cache:"no-store"});
      if(!r.ok)throw Error("Manifest unavailable");
      const data=await r.json();
      if(!migrationRelease(data))throw Error("Migration release not published");
      const url=newPath+"?v="+encodeURIComponent(data.version)+"&sha="+data.sha256;
      const apk=await fetch(url,{method:"HEAD",cache:"no-store",redirect:"error"});
      if(!apk.ok||Number(apk.headers.get("content-length"))!==data.bytes||!/application\/(vnd\.android\.package-archive|octet-stream)/i.test(apk.headers.get("content-type")||""))throw Error("APK not ready");
      byId("releaseTitle").textContent="Download v"+data.version;
      byId("releaseSize").textContent=(data.bytes/1000000).toFixed(1)+" MB · Android APK";
      byId("checksum").textContent=data.sha256;
      byId("apkLink").href=url;
      byId("releaseStatus").textContent="New signing-key release is available.";
      byId("pending").hidden=true;byId("ready").hidden=false;byId("migration").hidden=false;
    }catch(_){byId("releaseStatus").textContent="Replacement APK not verified. Please keep your existing app installed.";}
  }
  byId("retry").addEventListener("click",check);
  check();
})();
