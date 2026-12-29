// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkshopRegisterControls, registerLabels } from './WorkshopRegisterControls';

/**
 * Joris's Messer session is full. He switched its waiting list off (0280): Léa, who finds the
 * session full, reads a dead "Full" button instead of "Join waitlist". With the switch on, she
 * may still queue.
 */
vi.mock('next/link', () => ({ default: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const t = (key: string) => key;

function draw(waitlistEnabled: boolean, booking: 'none' | 'refused' = 'none') {
  const onRegister = vi.fn();
  act(() =>
    root.render(
      <WorkshopRegisterControls
        workshopId="w-5"
        booking={booking}
        full
        waitlistEnabled={waitlistEnabled}
        labels={registerLabels(t)}
        onRegister={onRegister}
      />,
    ),
  );
  return container.querySelector('button')!;
}

describe('a full session', () => {
  it('offers no waiting list when the Workshop keeps none', () => {
    const button = draw(false);
    expect(button.textContent).toBe('publicApp.me.workshops.fullClosed');
    expect(button.disabled).toBe(true);
  });

  it('offers no "Register again" to a refused person either: it could book nothing', () => {
    const button = draw(false, 'refused');
    expect(button.textContent).toBe('publicApp.me.workshops.fullClosed');
    expect(button.disabled).toBe(true);
  });

  it('offers the waiting list when the Workshop keeps one', () => {
    const button = draw(true);
    expect(button.textContent).toBe('publicApp.me.workshops.joinWaitlist');
    expect(button.disabled).toBe(false);
  });
});

describe('a place given up', () => {
  const press = (label: string) =>
    act(() => {
      [...document.querySelectorAll('button')]
        .filter((b) => b.textContent === label)
        .pop()!
        .click();
    });
  function booked(booking: 'confirmed' | 'waitlisted') {
    const onCancel = vi.fn();
    act(() =>
      root.render(
        <WorkshopRegisterControls
          workshopId="w-5"
          booking={booking}
          full
          waitlistEnabled
          labels={registerLabels(t)}
          onCancel={onCancel}
        />,
      ),
    );
    return onCancel;
  }

  it('asks first: the next on the waitlist may get it', () => {
    const onCancel = booked('confirmed');
    press('publicApp.me.workshops.cancel');
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('publicApp.me.workshops.askCancel.help');
    press('publicApp.me.workshops.askCancel.keep');
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();

    press('publicApp.me.workshops.cancel');
    press('publicApp.me.workshops.cancel');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('asks about the turn on the waitlist in its own words', () => {
    const onCancel = booked('waitlisted');
    press('publicApp.me.workshops.leaveWaitlist');
    expect(document.body.textContent).toContain('publicApp.me.workshops.askLeave.help');
    press('publicApp.me.workshops.leaveWaitlist');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
