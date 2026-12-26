'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { changeText, messageText, type NamedBout } from './schedule-change-words';
import type { ScheduleUndo } from './useScheduleUndo';

/** The words of each button: with its change, without one, and its keys. */
const BUTTONS = [
  {
    button: 'undo',
    of: 'organizer.schedulePage.grid.undoOf',
    name: 'organizer.schedulePage.grid.undo',
    title: 'organizer.schedulePage.grid.undoTitle',
  },
  {
    button: 'redo',
    of: 'organizer.schedulePage.grid.redoOf',
    name: 'organizer.schedulePage.grid.redo',
    title: 'organizer.schedulePage.grid.redoTitle',
  },
] as const;

/** Undo and Redo of the toolbar. Each says what it will do; off, it says its name alone. */
export function UndoButtons({
  history,
  bouts,
}: {
  history: ScheduleUndo;
  bouts: readonly NamedBout[];
}) {
  const { t } = useI18n();
  return (
    <>
      {BUTTONS.map(({ button, of, name, title }) => {
        const change = history.changes[button];
        const label = change ? t(of, { what: changeText(change, bouts, t) }) : t(name);
        return (
          <button
            key={button}
            type="button"
            onClick={() => history.press(button)}
            disabled={!change}
            title={change ? `${label} · ${t(title)}` : t(title)}
            className="max-w-64 truncate rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background disabled:opacity-40"
          >
            {label}
          </button>
        );
      })}
    </>
  );
}

/**
 * The line at the bottom: what went away, with its Undo, or why a button did not do all it says. Its ✕
 * and its six seconds only hide it: the button of the toolbar still has the change.
 */
export function UndoMessageLine({
  history,
  bouts,
}: {
  history: ScheduleUndo;
  bouts: readonly NamedBout[];
}) {
  const { t } = useI18n();
  const { message } = history;
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 z-overlay flex -translate-x-1/2 items-center gap-3 rounded-lg bg-strong px-4 py-2.5 text-sm text-strong-foreground shadow-lg"
    >
      <span>{messageText(message, bouts, t)}</span>
      {message.kind === 'removed' && (
        <button
          type="button"
          onClick={history.pressMessage}
          className="rounded bg-white/15 px-2 py-1 font-semibold text-strong-foreground hover:bg-white/25"
        >
          {t('organizer.schedulePage.grid.undoAction')}
        </button>
      )}
      <button
        type="button"
        aria-label={t('organizer.schedulePage.grid.dismiss')}
        onClick={history.dismissMessage}
        className="text-strong-foreground/70 hover:text-strong-foreground"
      >
        ✕
      </button>
    </div>
  );
}
