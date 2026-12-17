'use client';

import { useState } from 'react';
import { Button, Modal } from '@myclash/ui';
import type { CallRoll, CallSeat } from '@myclash/types/armoury';
import type { Translate } from '../armoury-words';
import { fighterWords, initiativeRolls } from '../call-rows';
import type { RollAction } from '../useArmoury';
import { FaceForm } from './TypedDice';

/**
 * "Fix" (ruling 1423): a face typed wrong (14 for 17) is corrected. The dialog lists her initiative
 * faces in order ("1st roll 14", "again 11"), each with its own field: saving one changed face
 * sends `fix-initiative` with that roll's `seq`, and closes; an unchanged face sends nothing. The
 * history keeps both rows and the queue sorts again. Her weapon stays: the dialog says so when she
 * holds one.
 */
export function FixInitiative({
  seat,
  rolls,
  onRoll,
  t,
}: {
  seat: CallSeat;
  rolls: readonly CallRoll[];
  onRoll: (action: RollAction) => void;
  t: Translate;
}) {
  const [open, setOpen] = useState(false);
  const name = fighterWords(seat, t);
  const save = (seq: number, was: number, face: number) => {
    if (face !== was) {
      const { matchId, teamId, number } = seat;
      onRoll({ kind: 'fix-initiative', seat: { matchId, teamId, number }, seq, face });
    }
    setOpen(false);
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {t('organizer.armoury.fix.button')}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('organizer.armoury.fix.title', { name })}
        description={t('organizer.armoury.fix.help')}
        footer={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('common.cancel')}
          </Button>
        }
      >
        <FaceList faces={initiativeRolls(rolls, seat)} onSave={save} t={t} />
        {seat.weapon !== null && (
          <p className="mt-4 text-sm text-foreground-secondary">
            {t('organizer.armoury.fix.weaponStays')}
          </p>
        )}
      </Modal>
    </>
  );
}

/** Her faces in roll order: "1st roll", then "again", each with its field and "Save". */
function FaceList({
  faces,
  onSave,
  t,
}: {
  faces: { seq: number; face: number }[];
  onSave: (seq: number, was: number, face: number) => void;
  t: Translate;
}) {
  return (
    <ul className="flex flex-col gap-3">
      {faces.map((roll, at) => {
        const words = t(at === 0 ? 'organizer.armoury.fix.first' : 'organizer.armoury.fix.again');
        return (
          <li key={roll.seq} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="w-20 text-foreground-secondary">{words}</span>
            <FaceForm
              label={t('organizer.armoury.fix.faceOf', { roll: words })}
              saveLabel={t('organizer.armoury.fix.saveFace', { roll: words })}
              initial={roll.face}
              onSave={(face) => onSave(roll.seq, roll.face, face)}
              t={t}
            />
          </li>
        );
      })}
    </ul>
  );
}
