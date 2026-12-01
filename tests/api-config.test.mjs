import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const script=fs.readFileSync(new URL('../frontend/api-config.js',import.meta.url),'utf8');
function resolve(hostname,configured='') {
  const window={}; vm.runInNewContext(script.replace('const API_BASE_URL = "";','const API_BASE_URL = '+JSON.stringify(configured)+';'),{window,location:{hostname,search:'?api=https://bad.example'},URL});
  return window.NoidaApiConfig.baseUrl;
}
test('production, preview and localhost use the intended backend',()=>{
 assert.equal(resolve('noidabus.netlify.app'),'https://noida-bus-tracker.onrender.com');
 assert.equal(resolve('deploy-preview-12--noidabus.netlify.app'),'/fleet-data');
 assert.equal(resolve('localhost'),'http://127.0.0.1:8000');
});
test('trusted deployment override; no query-parameter override',()=>{
 assert.equal(resolve('example.com','https://api.example.com/'),'https://api.example.com');
 assert.equal(resolve('example.com','/custom-proxy/'),'/custom-proxy');
 assert.throws(()=>resolve('example.com','//bad.example'));
 assert.throws(()=>resolve('example.com','http://bad.example'));
 assert.throws(()=>resolve('example.com','https://user:pass@example.com'));
});
