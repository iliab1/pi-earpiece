import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeftoverSpeech } from '../../src/voice/leftover-speech.ts';

describe('LeftoverSpeech: words the voice model heard but did not hand over', () => {
  let sent: string[];
  let speech: LeftoverSpeech;
  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    speech = new LeftoverSpeech((parts) => sent.push(parts.join(' ')), { quietMs: 2500 });
  });
  afterEach(() => {
    speech.dispose();
    vi.useRealTimers();
  });

  it('passes on the rest of a sentence when the hand-over came mid-sentence', () => {
    speech.setUserState('speaking');
    speech.delegated(' add count to the Notes');
    speech.userTurn(' add count to the Notes');
    speech.userTurn(" class. Don't run the test suite or add");
    speech.setUserState('listening');
    speech.userTurn(" tests. I'll run it myself");
    vi.advanceTimersByTime(2400);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(sent).toEqual(["class. Don't run the test suite or add tests. I'll run it myself"]);
  });

  it('passes on only the part the hand-over did not carry', () => {
    speech.delegated('fix the tags');
    // and reports the part it did, so the extension knows the session has it
    expect(speech.userTurn('Fix the tags, but keep the API')).toBe('Fix the tags');
    vi.advanceTimersByTime(3000);
    expect(sent).toEqual(['but keep the API']);
  });

  it('names the turns a hand-over takes with it', () => {
    speech.userTurn('Fix the refund bug.');
    speech.userTurn('The one on partial orders.');
    expect(speech.delegated('')).toEqual(['Fix the refund bug.', 'The one on partial orders.']);
    expect(speech.delegated('')).toEqual([]);
  });

  it('passes on nothing when the hand-over carried everything', () => {
    expect(speech.userTurn('Fix the refund bug.')).toBe('');
    speech.delegated('');
    vi.advanceTimersByTime(10_000);
    expect(sent).toEqual([]);
  });

  it('waits until the user has stopped speaking for 2.5 s', () => {
    speech.userTurn('Titles over eighty');
    speech.setUserState('speaking');
    vi.advanceTimersByTime(10_000);
    expect(sent).toEqual([]);
    speech.userTurn(' characters');
    speech.setUserState('listening');
    vi.advanceTimersByTime(2500);
    expect(sent).toEqual(['Titles over eighty characters']);
  });
});
