import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EventLog } from '../../src/voice/event-log.ts';

const tempDir = () => mkdtempSync(join(tmpdir(), 'pi-earpiece-'));

describe('EventLog', () => {
  it('writes one JSON line per event, with the time since the conversation started', () => {
    let now = Date.parse('2026-01-02T03:04:05.000Z');
    const dir = tempDir();
    const log = new EventLog({ dir, now: () => now });
    log.log('session.start', { model: 'gpt-live-1.1', voice: 'marin' });
    now += 1500;
    log.log('turn', { role: 'user', text: 'hello', interrupted: false });

    expect(readdirSync(dir)).toEqual(['2026-01-02T03-04-05-000Z.jsonl']);
    const lines = readFileSync(log.path!, 'utf8').trim().split('\n');
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      {
        t: '2026-01-02T03:04:05.000Z',
        ms: 0,
        type: 'session.start',
        model: 'gpt-live-1.1',
        voice: 'marin',
      },
      {
        t: '2026-01-02T03:04:06.500Z',
        ms: 1500,
        type: 'turn',
        role: 'user',
        text: 'hello',
        interrupted: false,
      },
    ]);
  });

  it('passes every event to subscribers until they unsubscribe', () => {
    const log = new EventLog({ write: false });
    const seen: string[] = [];
    const unsubscribe = log.subscribe((entry) => seen.push(entry.type));
    log.log('session.start');
    unsubscribe();
    log.log('session.end');
    expect(seen).toEqual(['session.start']);
  });

  it('streams words still being spoken without keeping or writing them', () => {
    const log = new EventLog({ dir: tempDir() });
    const seen: string[] = [];
    log.subscribe((entry) => seen.push(entry.type));
    log.log('turn.partial', { role: 'user', text: 'hel' });
    log.log('turn', { role: 'user', text: 'hello', interrupted: false });
    expect(seen).toEqual(['turn.partial', 'turn']);
    expect(log.entries.map((e) => e.type)).toEqual(['turn']);
    expect(readFileSync(log.path!, 'utf8')).not.toContain('turn.partial');
  });

  it('writes no file when told not to', () => {
    const log = new EventLog({ write: false });
    log.log('session.start');
    expect(log.path).toBeUndefined();
    expect(log.entries).toHaveLength(1);
  });
});
