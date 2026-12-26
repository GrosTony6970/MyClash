/**
 * May a change on the public bracket move (DESIGN.md, "Layout and motion")?
 *
 * Once a read of this browser has landed. Or once the channel is up: one that joins at the first try
 * reads nothing and the server's picture stands, so with the read alone the first winner that a
 * spectator waits for would never move. One that joins after it failed does read, and if no poll had
 * landed before, up to three older changes can move with that read: rare, and accepted. In a page the
 * phone kept the picture is an old one: there only the read counts.
 */
export function bracketArmed({
  hasRead,
  channelStatus,
  inCopy,
}: {
  hasRead: boolean;
  /** The channel's last word, from `useRealtimeWithFallback`. */
  channelStatus: string | null;
  inCopy: boolean;
}): boolean {
  return hasRead || (channelStatus === 'SUBSCRIBED' && !inCopy);
}
