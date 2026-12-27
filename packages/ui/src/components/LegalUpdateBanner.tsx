'use client';

import { useEffect, useState } from 'react';
import type { LegalDocumentKind } from '@myclash/types';
import { Button } from './Button';

export interface LegalUpdateBannerProps {
  t: (key: string) => string;
  /** Where the published text of a document is, in the reader's language. */
  urlOf: (kind: LegalDocumentKind) => string;
  /** The changed documents this account has not accepted. Outside the component: it is read once. */
  readPending: (signal: AbortSignal) => Promise<LegalDocumentKind[]>;
  /** Records the acceptance: `acceptLegal` of `@myclash/api-client`. */
  accept: () => Promise<'saved' | 'stale' | 'failed'>;
  /** Hears every recorded acceptance, this banner's or Settings': `onLegalAccepted`. */
  onAccepted: (listener: (pending: LegalDocumentKind[]) => void) => () => void;
}

function usePending({
  readPending,
  onAccepted,
}: Pick<LegalUpdateBannerProps, 'readPending' | 'onAccepted'>): LegalDocumentKind[] {
  const [pending, setPending] = useState<LegalDocumentKind[]>([]);

  useEffect(() => {
    // Ended with the page: `/me` renews a login, and an answer that lands after a sign-out would bring it back.
    const controller = new AbortController();
    void readPending(controller.signal).then((kinds) => {
      if (!controller.signal.aborted) setPending(kinds);
    });
    const stopHearing = onAccepted((kinds) => {
      // An acceptance is newer than a read still on its way: that answer would bring the banner back.
      controller.abort();
      setPending(kinds);
    });
    return () => {
      controller.abort();
      stopHearing();
    };
  }, [readPending, onAccepted]);

  return pending;
}

function useRecord(accept: LegalUpdateBannerProps['accept']) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'stale' | 'failed' | null>(null);

  async function record() {
    setBusy(true);
    const end = await accept();
    setProblem(end === 'saved' ? null : end);
    setBusy(false);
  }

  return { record, busy, problem };
}

function ReadLink({
  kind,
  props: { t, urlOf },
  onOpen,
}: {
  kind: LegalDocumentKind;
  props: LegalUpdateBannerProps;
  onOpen: () => void;
}) {
  return (
    <a
      href={urlOf(kind)}
      target="_blank"
      rel="noreferrer"
      onClick={onOpen}
      // The middle button opens a tab too, and is no `click`.
      onAuxClick={(e) => e.button === 1 && onOpen()}
      className="rounded-md border border-border px-3 py-1.5 font-semibold hover:bg-background"
    >
      {kind === 'terms' ? t('legal.banner.readTerms') : t('legal.banner.readPrivacy')}
    </a>
  );
}

/**
 * Shown when a policy has been revised since this account last accepted one.
 *
 * Two presses: the first opens the changed text, the second records the consent. "I accept" is not
 * on the screen before every changed document was opened: a consent to a text nobody was shown is
 * worse than none. One link per document, because a browser opens one tab per press.
 *
 * A banner, not a wall. The alternative, an interstitial nobody can dismiss, would lock a Fighter
 * out of their own schedule mid-event over a sub-processor being added to the privacy policy. The
 * account already agreed to a prior version, and the update can wait until they are off the piste.
 *
 * One component for the two apps that sign people in; each gives it its own addresses.
 */
export function LegalUpdateBanner(props: LegalUpdateBannerProps) {
  const { t } = props;
  const pending = usePending(props);
  const { record, busy, problem } = useRecord(props.accept);
  const [opened, setOpened] = useState<LegalDocumentKind[]>([]);
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || pending.length === 0) return null;

  return (
    <div
      role="status"
      className="border-b border-border bg-surface px-4 py-3 text-sm text-foreground"
    >
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-3 gap-y-2 text-center">
        <span className="font-semibold">{t('legal.banner.title')}</span>
        <span className="text-foreground-secondary">{t('legal.banner.body')}</span>
        <span className="flex flex-wrap items-center justify-center gap-3">
          {pending.map((kind) => (
            <ReadLink
              key={kind}
              kind={kind}
              props={props}
              onOpen={() => setOpened((before) => [...before, kind])}
            />
          ))}
          {pending.every((kind) => opened.includes(kind)) && (
            <Button type="button" size="sm" onClick={() => void record()} disabled={busy}>
              {busy ? t('legal.banner.accepting') : t('legal.banner.accept')}
            </Button>
          )}
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="text-muted underline-offset-2 hover:underline"
          >
            {t('legal.banner.dismiss')}
          </button>
        </span>
        {problem && (
          <span className="basis-full text-danger">
            {problem === 'stale' ? t('legal.accept.stale') : t('legal.banner.saveError')}
          </span>
        )}
      </div>
    </div>
  );
}
