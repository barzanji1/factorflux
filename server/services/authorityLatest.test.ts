import { test, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import { latestBrokerAuthorityQuery, latestCarrierAuthorityQuery } from "./authorityLatest";

after(() => pool.end());

test("latest authority query selects one full latest row per broker/debtor in SQL", () => {
  const { sql } = latestBrokerAuthorityQuery().toSQL();
  assert.match(sql, /distinct on \("broker_authority_checks"\."entity_type", "broker_authority_checks"\."entity_id"\)/i);
  assert.match(sql, /order by .*"entity_type", .*"entity_id", .*"checked_at" desc, .*"id" desc/i);
  assert.match(sql, /"raw_response"/);
  assert.doesNotMatch(sql, /\blimit\b/i, "Do not silently truncate the full authority summary.");
});
test("carrier authority query selects latest per carrier and retains joined names", () => {
  const { sql } = latestCarrierAuthorityQuery().toSQL();
  assert.match(sql, /distinct on \("carrier_authority_checks"\."carrier_id"\)/i);
  assert.match(sql, /left join "clients"/i);
  assert.match(sql, /"checked_at" desc, .*"id" desc/i);
  assert.match(sql, /"clients"\."name"/);
});
