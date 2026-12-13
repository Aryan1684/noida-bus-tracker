/* Local reconciliation only. No bank connection and no automatic payment receipt. */
(function(root){"use strict";
function parseCSV(text){
 if(typeof text!=="string"||text.length>2000000)throw Error("CSV too large (2 MB limit)");
 text=text.replace(/^\uFEFF/,"");const rows=[];let row=[],field="",quoted=false,closed=false;
 for(let i=0;i<text.length;i++){const ch=text[i];if(quoted){if(ch==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=ch;continue;}
 if(ch==='"'&&!field&&!closed){quoted=true;continue;}if(ch===","||ch==="\n"||ch==="\r"){row.push(field.trim());field="";closed=false;if(ch!==","){if(row.some(Boolean))rows.push(row);row=[];if(ch==="\r"&&text[i+1]==="\n")i++;}continue;}if(closed||ch==='"')throw Error("Malformed CSV");field+=ch;}
 if(quoted)throw Error("Unclosed CSV quote");row.push(field.trim());if(row.some(Boolean))rows.push(row);if(rows.length<2)throw Error("CSV must contain a header and at least one transaction");if(rows.length>10001)throw Error("Too many rows");
 const header=rows.shift();if(rows.some(r=>r.length!==header.length))throw Error("CSV rows have unequal column counts");return {header,rows};
}
function paise(value){const s=String(value).trim().replace(/^₹\s*/,"").replace(/,/g,"");if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(s))return null;const [a,b=""]=s.split(".");const n=Number(a)*100+Number(b.padEnd(2,"0"));return Number.isSafeInteger(n)&&n>0?n:null;}
function utr(value){const s=String(value).trim();return /^\d{12}$/.test(s)?s:null;}
function isoDate(value){const s=String(value).trim();const m=/^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/.exec(s);if(!m)return null;const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));return d.toISOString().slice(0,10)===s.slice(0,10)?s.slice(0,10):null;}
function reconcile(merchant,claims,used=[]){
 const already=new Set(used.map(utr).filter(Boolean)),byRef=new Map(),claimCount=new Map();
 for(const t of merchant){const ref=utr(t.reference);if(!ref)continue;if(!byRef.has(ref))byRef.set(ref,[]);byRef.get(ref).push(t);}
 for(const c of claims){const ref=utr(c.reference);if(ref)claimCount.set(ref,(claimCount.get(ref)||0)+1);}
 return claims.map(c=>{const ref=utr(c.reference),a=paise(c.amount),day=isoDate(c.date);let state="unmatched",reason="No matching transaction";
 if(!ref||a===null||!day){state="review";reason="Invalid reference, amount or ISO date";}
 else if(already.has(ref)||claimCount.get(ref)>1){state="review";reason="Duplicate or previously acknowledged reference";}
 else {const rows=byRef.get(ref)||[];if(rows.length>1){state="review";reason="Multiple merchant rows for reference";}
 else if(rows.length===1){const t=rows[0];if(String(t.status).trim().toLowerCase()!=="success"||String(t.direction).trim().toLowerCase()!=="credit"){state="review";reason="Not an explicit successful credit";}
 else if(paise(t.amount)!==a||isoDate(t.date)!==day){state="review";reason="Amount or date mismatch";}
 else{state="match";reason="Reference, amount, date and successful credit match";}}}
 return {reference:ref||"",amount:a===null?"":(a/100).toFixed(2),date:day||"",state,reason};});
}
if(typeof module!=="undefined"&&module.exports)module.exports={parseCSV,paise,utr,isoDate,reconcile};else root.NoidaReconcile={parseCSV,paise,utr,isoDate,reconcile};
})(typeof window!=="undefined"?window:globalThis);
