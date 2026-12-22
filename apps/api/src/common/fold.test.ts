import { describe, expect, it } from 'vitest';
import { fold } from './fold';

describe("fold: the server's name fold", () => {
  it('drops case and accents', () => {
    expect(fold('Déclarant LYÓN')).toBe('declarant lyon');
  });

  it('spells out œ æ ø ł ß, which have no accent to drop', () => {
    expect(fold('Cœur Kjær Søren Łukasz Strauß')).toBe('coeur kjaer soren lukasz strauss');
  });
});
