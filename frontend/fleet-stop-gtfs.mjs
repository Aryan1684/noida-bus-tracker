import {validPoint} from "./fleet-stop-review.mjs";
export const NOIDA_GTFS_URL="https://maps.reclaim.city/gtfs/noida.zip";
export const NOIDA_GTFS_SHA256="39642bad503891cfe2d24455eab8e650f0b9d7b815241f9d5bc26e18bed2df8c";
export function parseCsv(text) {
  const rows=[];let row=[],field="",quoted=false;
  text=text.replace(/^\uFEFF/,"");
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++}else if(c==='"')quoted=false;else field+=c}
    else if(c==='"'&&!field)quoted=true;
    else if(c===','){row.push(field);field=""}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(Boolean))rows.push(row);row=[];field=""}
    else field+=c;
  }
  if(quoted)throw Error("Invalid quoted CSV");
  row.push(field);if(row.some(Boolean))rows.push(row);
  const header=rows.shift();if(!header||new Set(header).size!==header.length)throw Error("Invalid GTFS header");
  if(rows.length>100000||rows.some(r=>r.length!==header.length))throw Error("Invalid or oversized GTFS table");
  return rows.map(r=>Object.fromEntries(header.map((k,i)=>[k,r[i]])));
}
export function parseGtfs(files){
 const routes=new Map(),trips=new Map(),stopRoutes=new Map(),sequences=new Map();
 for(const r of parseCsv(files["routes.txt"])){const t=Number(r.route_type);if(r.route_id&&(t===3||t>=700&&t<800))routes.set(r.route_id,r.route_short_name||r.route_long_name||r.route_id)}
 for(const t of parseCsv(files["trips.txt"]))if(t.trip_id&&routes.has(t.route_id))trips.set(t.trip_id,t.route_id);
 for(const t of parseCsv(files["stop_times.txt"])){
   if(!trips.has(t.trip_id)||!t.stop_id||!t.stop_sequence.trim()||!Number.isSafeInteger(Number(t.stop_sequence))||Number(t.stop_sequence)<0)continue;
   const route=trips.get(t.trip_id);
   if(!stopRoutes.has(t.stop_id))stopRoutes.set(t.stop_id,new Set());
   stopRoutes.get(t.stop_id).add(route);
   if(!sequences.has(t.trip_id))sequences.set(t.trip_id,[]);
   sequences.get(t.trip_id).push({id:t.stop_id,sequence:Number(t.stop_sequence)});
 }
 const stops=[],ids=new Set();
 for(const s of parseCsv(files["stops.txt"])){
   if(!s.stop_id||ids.has(s.stop_id)||!stopRoutes.has(s.stop_id)||!["","0",undefined].includes(s.location_type))continue;
   if(!s.stop_lon?.trim()||!s.stop_lat?.trim())continue;
   const point=[Number(s.stop_lon),Number(s.stop_lat)];if(!validPoint(point))continue;
   ids.add(s.stop_id);stops.push({id:"gtfs/"+s.stop_id,name:(s.stop_name||"Unnamed GTFS stop").slice(0,160),point,source:"Reclaim.city / Chalo GTFS",license:"Source licence not stated",kind:"scheduled_stop",gtfsRoutes:[...stopRoutes.get(s.stop_id)].map(r=>({id:r,name:routes.get(r)}))});
 }
 const patterns=new Map();
 for(const [trip,seq] of sequences){
   seq.sort((a,b)=>a.sequence-b.sequence);
   if(seq.some((s,i)=>!ids.has(s.id)||i>0&&s.sequence===seq[i-1].sequence))continue;
   const route=trips.get(trip),stopIds=seq.map(s=>"gtfs/"+s.id),key=JSON.stringify([route,stopIds]);
   patterns.set(key,{routeId:route,routeName:routes.get(route),stopIds});
 }
 return {stops,patterns:[...patterns.values()]};
}
export async function readGtfsZip(bytes){
 const v=new DataView(bytes),u=new Uint8Array(bytes);
 if(u.length>2*1024*1024||u.length<22)throw Error("GTFS ZIP must be under 2 MB");
 const need=new Set(["stops.txt","routes.txt","trips.txt","stop_times.txt"]),files={};
 let e=-1;for(let i=u.length-22;i>=Math.max(0,u.length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===u.length){e=i;break}
 if(e<0||v.getUint16(e+4,true)||v.getUint16(e+6,true))throw Error("Invalid or multipart ZIP");
 const count=v.getUint16(e+10,true),size=v.getUint32(e+12,true),start=v.getUint32(e+16,true);
 if(count>128||start+size!==e)throw Error("Invalid ZIP directory");
 let p=start,total=0;const decoder=new TextDecoder("utf-8",{fatal:true});
 for(let n=0;n<count;n++){
   if(p+46>e||v.getUint32(p,true)!==0x02014b50)throw Error("Invalid central directory");
   const flags=v.getUint16(p+8,true),method=v.getUint16(p+10,true),compressed=v.getUint32(p+20,true),expanded=v.getUint32(p+24,true),nameLen=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),offset=v.getUint32(p+42,true);
   if(p+46+nameLen+extra+comment>e)throw Error("Invalid ZIP entry");
   const name=decoder.decode(u.subarray(p+46,p+46+nameLen));p+=46+nameLen+extra+comment;
   if(!need.has(name))continue;
   if(Object.hasOwn(files,name)||flags&1||![0,8].includes(method)||expanded>4*1024*1024||(total+=expanded)>8*1024*1024||offset+30>start||v.getUint32(offset,true)!==0x04034b50)throw Error("Unsupported or oversized ZIP entry");
   const data=offset+30+v.getUint16(offset+26,true)+v.getUint16(offset+28,true);
   if(data+compressed>start)throw Error("Truncated ZIP entry");
   let out=u.subarray(data,data+compressed);
   if(method===8){
     const reader=new Blob([out]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
     const chunks=[];let len=0;
     try{while(true){const {value,done}=await reader.read();if(done)break;len+=value.length;if(len>expanded)throw Error("ZIP expanded beyond declared size");chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
     out=new Uint8Array(len);let pos=0;for(const chunk of chunks){out.set(chunk,pos);pos+=chunk.length}
   }
   if(out.length!==expanded)throw Error("GTFS ZIP size mismatch");
   files[name]=decoder.decode(out);
 }
 if([...need].some(n=>!Object.hasOwn(files,n)))throw Error("Missing required GTFS tables");
 return parseGtfs(files);
}
