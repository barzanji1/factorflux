import assert from "node:assert/strict";
import { test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { chatChannelReadQuery, presentChatChannels } from "./chatChannelReads";

test("channel reads use one bounded set of joins and scope private channels", () => {
  const query = new PgDialect().sqlToQuery(chatChannelReadQuery("private-user-id"));
  assert(query.params.includes("private-user-id"));
  assert(!query.sql.includes("private-user-id"), "User identity must stay parameterized");
  assert.match(query.sql, /GROUP BY channel_id/);
  assert.match(query.sql, /max\(last_read_at\)/);
  assert.match(query.sql, /SELECT DISTINCT channel_id,user_id/);
  assert.match(query.sql, /c\.type='channel' OR m\.channel_id IS NOT NULL/);
  assert.match(query.sql, /root\.deleted_at IS NULL/);
  assert.match(query.sql, /"chat_messages"\."deleted_at" IS NULL/);
});
test("channel presentation retains direct partner avatars and exact unread counts", () => {
  const members = [{ id: "me", name: "Me", profileImageUrl: null },
    { id: "other", name: "Colleague", profileImageUrl: "/profile.png" }];
  const [direct, shared] = presentChatChannels([
    { id: 1, name: null, type: "direct", unreadCount: 3, members },
    { id: 2, name: "general", type: "channel", unreadCount: 0, members },
  ], "me");
  assert.equal(direct.directName, "Colleague");
  assert.equal(direct.directProfileImageUrl, "/profile.png");
  assert.equal(direct.unreadCount, 3);
  assert.equal(shared.directName, null);
});
