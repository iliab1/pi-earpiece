import { describe, expect, it } from 'vitest';
import { PermissionQuestions, classify } from '../../src/voice/permission-questions.ts';

describe('classify: is this a yes or a no?', () => {
  it.each([
    'Yes.',
    ' yeah',
    'Yep, go ahead.',
    'Sure, do it',
    'OK',
    'Okay, that’s fine.',
    'Allow it',
    'Yes please',
    'Okay, uh please approve',
    'Um, can you approve the request',
    '. Approved',
  ])('takes "%s" as yes', (said) => expect(classify(said)).toBe('yes'));

  it.each([
    'No.',
    'Nope',
    'no, don’t',
    'Do not run that',
    'Stop',
    'Wait',
    'Cancel that please',
    'Not now',
  ])('takes "%s" as no', (said) => expect(classify(said)).toBe('no'));

  it('takes no when both are said: a wrong yes could run something destructive', () => {
    expect(classify('Yes, no, wait')).toBe('no');
    expect(classify('okay no')).toBe('no');
  });

  it.each([
    'Yes but only the tests',
    'What does that command do?',
    'Sure, and then push it to the main branch as well',
    'Yesterday',
    'I know',
    '',
    '...',
  ])('takes "%s" as neither', (said) => expect(classify(said)).toBeUndefined());
});

describe('PermissionQuestions: which question an answer is for', () => {
  it('reads nothing as an answer until a question was asked aloud', () => {
    expect(new PermissionQuestions().heard('Yes')).toBeUndefined();
  });

  it('gives the answer to the question that was asked, once', () => {
    const questions = new PermissionQuestions();
    questions.asked('q1');
    expect(questions.heard('Yes.')).toEqual({ id: 'q1', answer: 'yes', fresh: true });
    expect(questions.heard('Sure')).toBeUndefined();
  });

  it('knows the same words arriving a second time, and does not answer twice', () => {
    let now = 0;
    const questions = new PermissionQuestions(() => now);
    questions.asked('q1');
    questions.asked('q2');
    expect(questions.heard('Yes.')).toMatchObject({ id: 'q1', fresh: true });
    now = 2000;
    expect(questions.heard(' yes')).toEqual({ id: 'q1', answer: 'yes', fresh: false });
    now = 20_000;
    expect(questions.heard('Yes.')).toEqual({ id: 'q2', answer: 'yes', fresh: true });
  });

  it('takes the same word again as the answer to the next question, asked meanwhile', () => {
    let now = 0;
    const questions = new PermissionQuestions(() => now);
    questions.asked('q1');
    expect(questions.heard('Yep')).toMatchObject({ id: 'q1', fresh: true });
    now = 1500;
    questions.asked('q2'); // the voice starts asking the next one
    now = 2000;
    expect(questions.heard('Yep')).toMatchObject({ id: 'q1', fresh: false }); // the first, again
    now = 6500;
    expect(questions.heard('Yep')).toEqual({ id: 'q2', answer: 'yes', fresh: true });
  });

  it('still knows a late repeat when no other question was asked', () => {
    let now = 0;
    const questions = new PermissionQuestions(() => now);
    questions.asked('q1');
    questions.heard('Yep');
    now = 6000;
    expect(questions.heard('Yep')).toMatchObject({ id: 'q1', fresh: false });
  });

  it('leaves the question open when what was said is neither yes nor no', () => {
    const questions = new PermissionQuestions();
    questions.asked('q1');
    expect(questions.heard('What does it do?')).toBeUndefined();
    expect(questions.heard('No')).toMatchObject({ id: 'q1', answer: 'no' });
  });

  it('answers the oldest question first, and none that was closed', () => {
    const questions = new PermissionQuestions();
    questions.asked('q1');
    questions.asked('q2');
    questions.close('q1');
    expect(questions.heard('Yes')).toMatchObject({ id: 'q2' });
  });
});
