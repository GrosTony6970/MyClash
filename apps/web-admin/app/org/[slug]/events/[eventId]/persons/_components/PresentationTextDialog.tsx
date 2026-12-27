'use client';

import { useId, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import {
  pasteOnOneLine,
  PRESENTATION_TEXT_MAX,
  presentationTextOf,
  type PresentationTextRow,
} from '@myclash/types/presentation';
import { Button, FormField, Modal } from '@myclash/ui';
import { errorOutcome, PageAlert } from '@/components/PageAlert';

/**
 * "Change for this Event": it opens on the text the Event already holds, else the profile's. It stays
 * open while the save is out, and after a refusal, with what was typed.
 */
export function PresentationTextDialog(props: {
  row: PresentationTextRow;
  busy: boolean;
  refused: string | null;
  onCancel: () => void;
  onSave: (text: string) => void;
}) {
  const { row, busy, refused, onCancel, onSave } = props;
  const { t } = useI18n();
  const formId = useId();
  const [text, setText] = useState(row.eventText ?? row.profileText ?? '');
  const [pressed, setPressed] = useState(false);
  const read = presentationTextOf(text);
  const empty = 'text' in read && read.text === null;
  return (
    <Modal
      open
      onClose={onCancel}
      busy={busy}
      size="lg"
      title={t('admin.orgPersons.bigScreen.changeTitle', { name: row.name })}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {busy ? t('admin.orgPersons.saving') : t('admin.orgPersons.saveChanges')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          setPressed(true);
          if (!empty) onSave(text);
        }}
      >
        <PageAlert outcome={refused ? errorOutcome(refused) : null} className="mb-4" />
        <OneLineField value={text} onChange={setText} refusedEmpty={pressed && empty} />
      </form>
    </Modal>
  );
}

/** One line of 80 characters, as in the Fighter's own profile. */
function OneLineField({
  value,
  onChange,
  refusedEmpty,
}: {
  value: string;
  onChange: (value: string) => void;
  refusedEmpty: boolean;
}) {
  const { t } = useI18n();
  return (
    <FormField
      label={t('admin.orgPersons.bigScreen.label')}
      hint={t('admin.orgPersons.bigScreen.charactersLeft', {
        count: PRESENTATION_TEXT_MAX - value.length,
      })}
      error={refusedEmpty ? t('admin.orgPersons.bigScreen.empty') : undefined}
      maxLength={PRESENTATION_TEXT_MAX}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onPaste={(event) => {
        const box = event.currentTarget;
        if (!pasteOnOneLine(box, event.clipboardData.getData('text'))) return;
        event.preventDefault();
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }}
    />
  );
}
