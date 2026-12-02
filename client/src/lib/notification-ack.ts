/** A rejected read-status write does not revoke previously authorized reads. */
export function isNotificationAcknowledgement(pathname: string) {
  return /^\/api\/(?:internal\/)?notifications\/(?:\d+\/read|read-all|mark-all-read)\/?$/.test(pathname);
}
