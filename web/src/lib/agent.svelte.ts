//! Shared state for the embedded agent terminal (prototype, server
//! flag `--agent-terminal`). The review viewer owns the terminal
//! panel; diff components only need "ask the agent about this", so
//! they go through this module instead of threading callbacks down
//! the component tree.

import type { DiffSelection } from './diffSelection';

export const agent = $state({
  /** Server runs with `--agent-terminal`. Set once by the viewer. */
  enabled: false,
  /** Panel visible. The terminal stays connected while hidden. */
  open: false,
});

type Paster = (text: string) => void;

let paster: Paster | null = null;
let pending: string[] = [];

/** The terminal panel registers how to paste into it. Text asked for
 *  before it connected is delivered on registration. */
export function registerPaster(p: Paster | null): void {
  paster = p;
  if (p && pending.length > 0) {
    const queued = pending;
    pending = [];
    for (const text of queued) p(text);
  }
}

/** Open the panel and paste `text` into the agent's prompt, as if the
 *  reviewer had pasted it. Nothing is submitted: the reviewer finishes
 *  the question and presses Enter themselves. */
export function askAgent(text: string): void {
  agent.open = true;
  if (paster) paster(text);
  else pending.push(text);
}

export interface SelectionContext {
  repo: string;
  file: string;
  patchset: number;
  baseCommit: string;
  tipCommit: string;
  selection: DiffSelection;
  /** The selected lines' text (hidden inter-hunk lines filled in). */
  text: string;
}

/** The context block pasted for a diff selection. The agent's system
 *  prompt explains the `[kata]` header. */
export function formatSelectionContext(c: SelectionContext): string {
  const s = c.selection;
  const lines = s.startLine === s.endLine ? `${s.startLine}` : `${s.startLine}-${s.endLine}`;
  const commit = s.side === 'tip' ? c.tipCommit : c.baseCommit;
  const fence = c.text.includes('```') ? '````' : '```';
  return (
    `[kata] repo ${c.repo}, patchset ${c.patchset}, ${s.side} side ` +
    `(${s.side === 'tip' ? 'after' : 'before'} the change, commit ${commit.slice(0, 12)})\n` +
    `${c.file}:${lines}\n` +
    `${fence}\n${c.text.replace(/\n$/, '')}\n${fence}\n`
  );
}
