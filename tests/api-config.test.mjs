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
 assert.equal(resolve('noidabus.netlify.app'),'https://noida-bus-tracker-processing.onrender.com');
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

test('the preview proxy, experience, and download endpoint use the production host',()=>{
  const origin=resolve('noidabus.netlify.app');
  const redirects=fs.readFileSync(new URL('../frontend/_redirects',import.meta.url),'utf8');
  const destinations=new Map(redirects.split('\n').map(line=>line.trim().split(/\s+/)));
  for(const path of ['/api/buses','/api/buses/nearby','/api/health','/api/web-status','/api/routes']){
    assert.equal(destinations.get('/fleet-data'+path),origin+path);
  }
  assert.equal(destinations.get('/app-experience.json'),origin+'/api/app-experience');
  for (const file of ['analytics.js','beta-download.js']) {
    assert.ok(fs.readFileSync(new URL('../frontend/'+file,import.meta.url),'utf8').includes(origin));
  }
});
