import { sql } from "drizzle-orm";
import { db } from "../db";
import { visibleChatMessage } from "./chatMessaging";

type Member = { id: string; name: string; profileImageUrl: string | null };
type Channel = { id: number; name: string | null; type: string; unreadCount: number; members: Member[] };

/** One statement instead of 1 + 2N reads; group imported duplicate memberships. */
export function chatChannelReadQuery(userId: string) {
  return sql`WITH mine AS (
    SELECT channel_id,max(last_read_at) AS last_read_at FROM chat_members
    WHERE user_id=${userId} GROUP BY channel_id
  ), eligible AS (
    SELECT DISTINCT c.id,c.name,c.type,m.last_read_at FROM chat_channels c
    LEFT JOIN mine m ON m.channel_id=c.id
    WHERE c.type='channel' OR m.channel_id IS NOT NULL
  ), member_lists AS (
    SELECT m.channel_id,jsonb_agg(jsonb_build_object(
      'id',u.id,'name',trim(concat(coalesce(u.first_name,''),' ',coalesce(u.last_name,''))),
      'profileImageUrl',u.profile_image_url)) AS members
    FROM (SELECT DISTINCT channel_id,user_id FROM chat_members
      WHERE channel_id IN (SELECT id FROM eligible)) m
    INNER JOIN users u ON u.id=m.user_id GROUP BY m.channel_id
  ), unread AS (
    SELECT chat_messages.channel_id,count(DISTINCT chat_messages.id)::int AS unread_count FROM chat_messages
    INNER JOIN eligible e ON e.id=chat_messages.channel_id
    WHERE ${visibleChatMessage}
      AND (e.last_read_at IS NULL OR chat_messages.created_at>e.last_read_at)
    GROUP BY chat_messages.channel_id
  )
  SELECT e.id,e.name,e.type,coalesce(u.unread_count,0)::int AS "unreadCount",
    coalesce(m.members,'[]'::jsonb) AS members
  FROM eligible e LEFT JOIN member_lists m ON m.channel_id=e.id
  LEFT JOIN unread u ON u.channel_id=e.id ORDER BY e.id`;
}

export function presentChatChannels(channels: Channel[], userId: string) {
  return channels.map(channel => {
    const other = channel.type === "direct" ? channel.members.find(member => member.id !== userId) : undefined;
    return { ...channel, unreadCount: Number(channel.unreadCount),
      directName: other?.name || null, directProfileImageUrl: other?.profileImageUrl || null };
  });
}

export async function readChatChannels(userId: string, database: Pick<typeof db, "execute"> = db) {
  const result = await database.execute(chatChannelReadQuery(userId));
  return presentChatChannels(result.rows as Channel[], userId);
}

export async function readChatUnreadCount(userId: string, database: Pick<typeof db, "execute"> = db) {
  const result = await database.execute(sql`WITH mine AS (
    SELECT channel_id,max(last_read_at) AS last_read_at FROM chat_members
    WHERE user_id=${userId} GROUP BY channel_id
  ) SELECT count(DISTINCT chat_messages.id)::int AS count FROM chat_messages
    INNER JOIN mine ON mine.channel_id=chat_messages.channel_id
    WHERE ${visibleChatMessage}
      AND (mine.last_read_at IS NULL OR chat_messages.created_at>mine.last_read_at)`);
  return Number(result.rows[0]?.count ?? 0);
}
