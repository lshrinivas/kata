//! Tests for the agent-terminal bridge: the pasted context block and
//! delivery of asks made before the terminal connected.

import { afterEach, describe, expect, test } from 'vitest';
import { agent, askAgent, formatSelectionContext, registerPaster } from './agent.svelte';
import type { DiffSelection } from './diffSelection';

const sel = (over: Partial<DiffSelection> = {}): DiffSelection => ({
  side: 'tip',
  startLine: 118,
  endLine: 120,
  startCol: 0,
  endCol: 3,
  multiLine: true,
  ...over,
} as DiffSelection);

afterEach(() => {
  registerPaster(null);
  agent.open = false;
});

describe('formatSelectionContext', () => {
  test('names repo, patchset, side, file and lines', () => {
    const out = formatSelectionContext({
      repo: 'cork',
      file: 'core/src/Planner.java',
      patchset: 3,
      baseCommit: 'aaaaaaaaaaaaaaaa',
      tipCommit: 'bbbbbbbbbbbbbbbb',
      selection: sel(),
      text: 'a\nb\nc\n',
    });
    expect(out).toBe(
      '[kata] repo cork, patchset 3, tip side (after the change, commit bbbbbbbbbbbb)\n' +
        'core/src/Planner.java:118-120\n' +
        '```\na\nb\nc\n```\n',
    );
  });

  test('single line and base side', () => {
    const out = formatSelectionContext({
      repo: 'r',
      file: 'f.rs',
      patchset: 1,
      baseCommit: 'base1234567890',
      tipCommit: 'tip',
      selection: sel({ side: 'base', startLine: 7, endLine: 7 }),
      text: 'x',
    });
    expect(out.split('\n')[0]).toContain('base side (before the change, commit base12345678)');
    expect(out.split('\n')[1]).toBe('f.rs:7');
  });

  test('uses a longer fence when the selection contains one', () => {
    const out = formatSelectionContext({
      repo: 'r',
      file: 'README.md',
      patchset: 1,
      baseCommit: 'b',
      tipCommit: 't',
      selection: sel(),
      text: '```sh\nls\n```',
    });
    expect(out).toContain('````\n```sh\nls\n```\n````\n');
  });
});

describe('askAgent', () => {
  test('opens the panel and queues until a paster registers', () => {
    const got: string[] = [];
    askAgent('one');
    expect(agent.open).toBe(true);
    registerPaster((t) => got.push(t));
    askAgent('two');
    expect(got).toEqual(['one', 'two']);
  });
});
