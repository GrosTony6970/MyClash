// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiKeyFormDialog, ConfirmDialog, Modal, PromptDialog } from '@myclash/ui';
import PersonalSpaceLayout from './layout';

/**
 * Ruling 1521: a Fighter's pages are blue, and the window of the medal import opened from them in
 * red. A dialog is drawn in `<body>`, outside the shell that sets the accent, so it must carry the
 * accent itself. The shell's sign-in read and menus are not the subject: it is a plain wrapper here.
 */
vi.mock('next/navigation', () => ({ usePathname: () => '/me' }));
vi.mock('../../src/components/PublicPersonalShell', () => ({
  PublicPersonalShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nothing = () => {};
/** One object: the dialog fills its form again each time this changes. */
const NO_MODELS = { anthropic: [], openai: [], google: [], mistral: [] };
const words = { title: 'Title', confirmLabel: 'Yes', cancelLabel: 'No' };
const DIALOGS: Array<[string, ReactNode]> = [
  ['Modal', <Modal key="m" open onClose={nothing} title="Title" />],
  ['Modal at the side', <Modal key="s" open onClose={nothing} title="Title" placement="side" />],
  [
    'ConfirmDialog',
    <ConfirmDialog key="c" open onConfirm={nothing} onCancel={nothing} {...words} />,
  ],
  ['PromptDialog', <PromptDialog key="p" open onConfirm={nothing} onCancel={nothing} {...words} />],
  [
    'AiKeyFormDialog',
    <AiKeyFormDialog
      key="a"
      open
      mode="create"
      models={NO_MODELS}
      ns="ai"
      t={(key: string) => key}
      onSubmit={nothing}
      onCancel={nothing}
    />,
  ],
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const accentOf = (node: ReactNode) => {
  act(() => root.render(node));
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog, 'the dialog is open').not.toBeNull();
  expect(host.contains(dialog), 'the dialog is drawn outside the page').toBe(false);
  return dialog!.closest('[data-accent]')?.getAttribute('data-accent') ?? null;
};

describe('the accent of a dialog', () => {
  it.each(DIALOGS)('%s opened from the personal space is blue', (_name, dialog) => {
    expect(accentOf(<PersonalSpaceLayout>{dialog}</PersonalSpaceLayout>)).toBe('personal');
  });

  it.each(DIALOGS)('%s opened from any other page keeps the default red', (_name, dialog) => {
    expect(accentOf(dialog)).toBeNull();
  });
});
