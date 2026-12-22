'use client';

import { useEffect, useRef, useState } from 'react';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import {
  HEMA_RATINGS_ID_MISSING_CODE,
  HEMA_RATINGS_NO_PAGE_CODE,
  HEMA_RATINGS_OFF_CODE,
  HEMA_RATINGS_UNREADABLE_CODE,
  type MedalProposal,
} from '@myclash/types/medal-proposals';
import { Button } from '@myclash/ui';
import { changedHemaNumber } from './hema-ratings-number';
import { MedalPicker, type Weapon } from './MedalPicker';
import type { MedalFormRow } from './profile-form';

type Look =
  | { kind: 'idle' | 'looking' | 'empty' }
  | { kind: 'failed'; failure: ApiFailure }
  | { kind: 'found'; proposals: MedalProposal[] };

interface ListProps {
  apiUrl: string;
  /** The medals of the form, the ones not saved yet included. */
  rows: MedalFormRow[];
  weapons: Weapon[];
  onAdd: (rows: MedalFormRow[]) => void;
}

/**
 * "Look on HEMA Ratings", above the medals of the profile. The API reads the page of the number the
 * server holds, so the button shows only while the form holds that same number.
 */
export function MedalImport({
  savedNumber,
  typedNumber,
  ...list
}: ListProps & {
  /** Null when there is none, or when a failed save leaves it unknown. */
  savedNumber: string | null;
  typedNumber: string;
}) {
  const { t } = useI18n();
  const saved = savedNumber?.trim() ?? '';

  if (!typedNumber.trim()) {
    return (
      <p className={SENTENCE}>
        <NumberLink words={t('publicApp.fighterProfile.look.noNumber')} />
      </p>
    );
  }
  if (changedHemaNumber(typedNumber, saved) !== undefined) {
    return <p className={SENTENCE}>{t('publicApp.fighterProfile.look.saveFirst')}</p>;
  }
  // An old profile may hold a number that is not digits. The API refuses it too.
  if (!/^\d+$/.test(saved)) {
    return (
      <p className={SENTENCE}>
        <NumberLink words={t('publicApp.fighterProfile.look.notDigits')} />
      </p>
    );
  }
  // Race: another number is saved while a call is out or a list is open. A new number is a new
  // button, so the list of the old one closes, and its late answer lands nowhere.
  return <LookButton key={saved} {...list} />;
}

const SENTENCE = 'mb-2 text-sm text-foreground-secondary';

function NumberLink({ words }: { words: string }) {
  return (
    <a
      href="#hema-ratings-number"
      className="font-semibold text-accent underline underline-offset-2"
    >
      {words}
    </a>
  );
}

function LookButton({ apiUrl, rows, weapons, onAdd }: ListProps) {
  const { t } = useI18n();
  const { look, start, close } = useLook(apiUrl);
  const button = useRef<HTMLButtonElement>(null);
  // The button is disabled during the call, and the browser then takes the focus from it. It gets it
  // back with no scroll, unless she went elsewhere meanwhile; the list has `returnFocus`.
  useEffect(() => {
    const ended = look.kind === 'failed' || look.kind === 'empty';
    if (ended && document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true });
    }
  }, [look]);
  return (
    <div className="mb-3">
      <Button
        ref={button}
        variant="outline"
        size="sm"
        loading={look.kind === 'looking'}
        onClick={() => void start()}
      >
        {t('publicApp.fighterProfile.look.button')}
      </Button>
      {look.kind === 'failed' && (
        <p role="alert" className="mt-2 text-sm text-danger">
          <Refusal failure={look.failure} />
        </p>
      )}
      {/* Always there: a screen reader announces a text that changes, not one that arrives with it. */}
      <div role="status">
        {look.kind === 'empty' && (
          <p className={`mt-2 ${SENTENCE}`}>{t('publicApp.fighterProfile.look.empty')}</p>
        )}
      </div>
      {look.kind === 'found' && (
        <MedalPicker
          proposals={look.proposals}
          rows={rows}
          weapons={weapons}
          onAdd={(added) => {
            onAdd(added);
            close();
          }}
          onClose={close}
          returnFocus={() => button.current}
        />
      )}
    </div>
  );
}

/** One call for each press, never a kept answer: the page or the number may have changed. */
function useLook(apiUrl: string) {
  const [look, setLook] = useState<Look>({ kind: 'idle' });

  const start = async () => {
    setLook({ kind: 'looking' });
    const answer = await apiRequest<{ proposals: MedalProposal[] }>(
      apiUrl,
      '/api/v1/fighters/me/hema-ratings/medal-proposals',
    );
    if (!answer.ok) setLook({ kind: 'failed', failure: answer });
    else if (answer.data.proposals.length === 0) setLook({ kind: 'empty' });
    else setLook({ kind: 'found', proposals: answer.data.proposals });
  };

  return { look, start, close: () => setLook({ kind: 'idle' }) };
}

/** `failureMessage` would show the server's own English for these. */
function Refusal({ failure }: { failure: ApiFailure }) {
  const { t } = useI18n();
  if (failure.kind !== 'http') return failureMessage(failure, t);
  switch (failure.code) {
    case HEMA_RATINGS_ID_MISSING_CODE:
      return <NumberLink words={t('publicApp.fighterProfile.look.noNumber')} />;
    case HEMA_RATINGS_NO_PAGE_CODE:
      return <NumberLink words={t('publicApp.fighterProfile.look.noPage')} />;
    case HEMA_RATINGS_OFF_CODE:
      return t('publicApp.fighterProfile.look.off');
    case HEMA_RATINGS_UNREADABLE_CODE:
      return t('publicApp.fighterProfile.look.unreadable');
  }
  // Two limits answer 429: hers, and the one that everybody at her address shares.
  if (failure.status === 429) return t('publicApp.fighterProfile.look.tooOften');
  if (failure.status === 503) return t('publicApp.fighterProfile.look.noAnswer');
  return t('common.error');
}
