'use client';

import { useEffect, useRef, useState } from 'react';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { Button, type Translator } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { HeadToHeadBlock, headingOf } from '@/components/HeadToHead';
import { readHeadToHead, versusPath } from '@/lib/head-to-head';

/**
 * The bouts between the fighter of a history and one opponent, in the history's window. One part for
 * one opponent: the only way to another is Back, which takes this part away, so an answer that lands
 * late changes nothing.
 */
export function Meetings({
  slug,
  opponentSlug,
  apiUrl,
  onBack,
}: {
  slug: string;
  opponentSlug: string;
  apiUrl: string;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const back = useRef<HTMLButtonElement>(null);
  /** Undefined while the read is out; null when it failed (logged by `readHeadToHead`). */
  const [answer, setAnswer] = useState<HeadToHead | null | undefined>(undefined);

  // The button that opened this is hidden now: the window's focus trap moves the focus only when the
  // window opens or closes, so it would fall out of the window.
  useEffect(() => back.current?.focus(), []);

  useEffect(() => {
    void readHeadToHead(apiUrl, versusPath(slug, opponentSlug)).then(setAnswer);
  }, [apiUrl, slug, opponentSlug]);

  return (
    <div>
      <Button ref={back} variant="outline" size="sm" className="mb-4 min-h-11" onClick={onBack}>
        ← {t('publicApp.headToHead.backToHistory')}
      </Button>
      {/* One status line, always there: a screen reader hears the answer land. */}
      <p role="status" className={answer?.shown ? 'sr-only' : 'p-6 text-center text-sm text-muted'}>
        {statusOf(answer, t)}
      </p>
      {answer?.shown && <HeadToHeadBlock answer={answer} returnTo={`/fighters/${slug}`} />}
    </div>
  );
}

function statusOf(answer: HeadToHead | null | undefined, t: Translator): string {
  if (answer === undefined) return t('common.loading');
  if (answer === null) return t('publicApp.headToHead.loadFailed');
  return answer.shown ? headingOf(answer, false, t) : t('publicApp.headToHead.nothingToShow');
}
