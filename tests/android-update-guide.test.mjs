import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../frontend/android-update.html',import.meta.url),'utf8');
test('migration guide works without JavaScript or network checks',()=>{
 // Only deferred analytics may run. The download itself must stay fully static.
 const guide = html.replace(/<script src="(?:api-config|analytics)\.js\?v=\d+" defer><\/script>/g, "");
 assert.doesNotMatch(guide,/<script\b|\bhidden\b|releaseStatus|Check again|not verified/i);
 assert.match(html,/<a[^>]+href="\/downloads\/noida-bus-tracker-install\.apk"[^>]+download=/);
});
test('download first and uninstall only for legacy installs',()=>{
 assert.ok(html.indexOf('Download the new APK') < html.indexOf('Uninstall the old app'));
 assert.match(html,/If the download fails, keep your old app installed/);
 assert.match(html,/v2\.1\.15 or older/);
 assert.match(html,/Skip uninstalling/);
});
