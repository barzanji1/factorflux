type MessageIdentity = { senderId: string | number; channelId: string | number; createdAt: string };

export function groupedChatMessage(previous: MessageIdentity | undefined, current: MessageIdentity): boolean {
  if (!previous || String(previous.senderId) !== String(current.senderId) ||
      String(previous.channelId) !== String(current.channelId)) return false;
  const before = new Date(previous.createdAt), after = new Date(current.createdAt);
  const interval = after.getTime() - before.getTime();
  return Number.isFinite(interval) && interval >= 0 && interval <= 300000 &&
    before.toDateString() === after.toDateString();
}

export function conversationPreview(body: string): string {
  if (/giphy|^\[gif\]|^gif:/i.test(body)) return "GIF";
  return body.replace(/\s+/g, " ").trim().slice(0, 110);
}
