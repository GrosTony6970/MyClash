'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Button } from '@myclash/ui';
import { shareLink, shareMessageKey, type ShareOutcome } from '@/lib/share-link';
import { useSharePress } from '@/lib/use-share-press';

/** How long the button shows what happened. A failed copy stays longer: it must be read. */
const SHOWS_MS = { copied: 2000, failed: 6000 };

/**
 * The Share button of a public page (quick win F19). `path` is the page's plain
 * address on this site: the address in the bar may carry `?return=…`, which is
 * the sender's way back, not the receiver's.
 *
 * The button shows what happened, then reads "Share" again; the same words go
 * to a polite live region for a screen reader. What a tap does is `shareLink`;
 * how long its message stays, and a second tap, are `useSharePress`.
 */
export function ShareButton({ path }: { path: string }) {
  const { t } = useI18n();
  const { outcome, press } = useSharePress<ShareOutcome>(SHOWS_MS);
  const share = () =>
    press(() => shareLink(window.location.origin + path, document.title, navigator));
  const messageKey = shareMessageKey(outcome);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        data-testid="share-button"
        onClick={() => void share()}
        className="min-h-11 shrink-0"
      >
        {t(messageKey ?? 'publicApp.share.share')}
      </Button>
      <span role="status" data-testid="share-status" className="sr-only">
        {messageKey ? t(messageKey) : ''}
      </span>
    </>
  );
}
