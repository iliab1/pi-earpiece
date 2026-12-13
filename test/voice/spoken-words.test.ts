import { describe, expect, it } from 'vitest';
import { withoutNoise } from '../../src/voice/spoken-words.ts';

describe('withoutNoise: sounds the transcript marks in brackets', () => {
  it('takes a marked sound out and keeps the words', () => {
    expect(withoutNoise('[cry ]Oh my God')).toBe('Oh my God');
    expect(withoutNoise('Fix it [laughs] please [sigh]')).toBe('Fix it please');
  });

  it("takes the voice's own sounds out of what it said", () => {
    expect(withoutNoise(' Pretty good here, [chuckle] hanging out.')).toBe(
      'Pretty good here, hanging out.',
    );
  });

  it('leaves nothing of a turn that was only a sound', () => {
    expect(withoutNoise('[cry]')).toBe('');
    expect(withoutNoise(' [ coughing ] ')).toBe('');
  });

  it('takes out a mark split over two pieces of transcript', () => {
    expect(withoutNoise('Yeah, do that [cry')).toBe('Yeah, do that');
    expect(withoutNoise(']Oh my God')).toBe('Oh my God');
  });

  it('returns words without marks untouched, spaces included', () => {
    expect(withoutNoise(' do that')).toBe(' do that');
  });
});
