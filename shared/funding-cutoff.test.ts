import {test} from "node:test";
import assert from "node:assert/strict";
import {fundingCutoffState} from "./funding-cutoff";
test("Denver cutoffs retain local times in winter and summer",()=>{
  for(const [date,abbreviation] of [["2026-01-05T21:00:00Z","MST"],["2026-07-06T20:00:00Z","MDT"]]) {
    const [ach,wire]=fundingCutoffState(new Date(date));
    assert.equal(ach.difference,15);assert(ach.imminent);assert.equal(wire.difference,-45);
    assert(ach.time.includes(`2:15 PM ${abbreviation}`));assert(wire.time.includes(`1:15 PM ${abbreviation}`));
  }
});
test("countdowns use elapsed time across both daylight-saving transitions",()=>{
  assert.equal(fundingCutoffState(new Date("2026-03-08T08:30:00Z"))[0].difference,705);
  assert.equal(fundingCutoffState(new Date("2026-11-01T07:30:00Z"))[0].difference,825);
});
test("cutoff now, elapsed cutoff and Denver midnight are unambiguous",()=>{
  assert.equal(fundingCutoffState(new Date("2026-07-06T20:15:00Z"))[0].difference,0);
  assert(fundingCutoffState(new Date("2026-07-06T20:15:01Z"))[0].passed);
  assert.equal(fundingCutoffState(new Date("2026-01-05T07:00:00Z"))[0].difference,855);
});
