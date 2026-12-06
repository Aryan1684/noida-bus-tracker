import test from "node:test";
import assert from "node:assert/strict";
import "../frontend/admin-charts.js";
const {number,rate,total}=globalThis.NoidaAdminCharts;
test("cache efficiency distinguishes no observations from zero hits",()=>{
  assert.equal(rate(0,0),null);
  assert.equal(rate(null,2),null);
  assert.equal(rate(0,5),0);
  assert.equal(rate(3,1),75);
  assert.equal(number(null),null);
  assert.equal(number(""),null);
  assert.equal(number(0),0);
  assert.equal(total({accepted:12,rejected:3}),15);
});
