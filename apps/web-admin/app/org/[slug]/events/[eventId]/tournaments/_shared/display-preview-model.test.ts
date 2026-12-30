import { describe, expect, it } from 'vitest';
import { displayPreviewModel } from './display-preview-model';

describe('displayPreviewModel', () => {
  it('resolves each side colour token to its shared palette style', () => {
    const m = displayPreviewModel({
      sideColors: { red: 'black', blue: 'green' },
      buttons: { clean: [], afterblow: [] },
    });
    expect(m.red.token).toBe('black');
    expect(m.blue.token).toBe('green');
    expect(m.red.panel).toMatch(/^#/); // hex from the same palette the scoreboard uses
  });

  it('keeps only visible buttons', () => {
    const m = displayPreviewModel({
      sideColors: { red: 'red', blue: 'blue' },
      buttons: {
        clean: [
          { label: '+1', value: 1, visible: true },
          { label: 'hidden', value: 2, visible: false },
        ],
        afterblow: [],
      },
    });
    expect(m.cleanButtons.map((b) => b.label)).toEqual(['+1']);
  });

  it('shows none when the ruleset has no afterblow buttons', () => {
    const model = displayPreviewModel({
      sideColors: { red: 'red', blue: 'blue' },
      buttons: { clean: [], afterblow: [] },
    });
    expect(model.afterblowButtons).toHaveLength(0);
  });

  it('still hides a button the operator marked invisible', () => {
    const model = displayPreviewModel({
      sideColors: { red: 'red', blue: 'blue' },
      buttons: {
        clean: [],
        afterblow: [
          { label: 'shown', defenderLabel: '', attackerPts: 2, defenderPts: 1, visible: true },
          { label: 'hidden', defenderLabel: '', attackerPts: 1, defenderPts: 1, visible: false },
        ],
      },
    });
    expect(model.afterblowButtons.map((b) => b.label)).toEqual(['shown']);
  });
});
