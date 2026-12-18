<script lang="ts">
  //! Docked agent terminal for one review (prototype, server flag
  //! `--agent-terminal`). An xterm.js view of a long-lived terminal
  //! that herdr-core keeps per review; kata's server relays bytes over
  //! a WebSocket (see `crates/kata-server/src/agent.rs`). Hiding the
  //! panel keeps the connection; closing the tab only detaches — the
  //! agent and its conversation keep running.
  //!
  //! "Ask" on a diff selection pastes a context block into the
  //! terminal through `askAgent` (lib/agent.svelte.ts). Nothing is
  //! submitted for the reviewer.

  import { onDestroy, onMount } from 'svelte';
  import { Terminal } from '@xterm/xterm';
  import { FitAddon } from '@xterm/addon-fit';
  import '@xterm/xterm/css/xterm.css';
  import { agent, registerPaster } from '../lib/agent.svelte';
  import { api } from '../lib/api';

  interface Props {
    repo: string;
    reviewNumber: number;
  }
  const { repo, reviewNumber }: Props = $props();

  let hostEl: HTMLDivElement | undefined = $state();
  let status: 'connecting' | 'connected' | 'ended' | 'error' = $state('connecting');
  let detail = $state('');
  let terminalName = $state('');
  /** The reviewer ended the session; the next connect starts a new
   *  agent, so the old screen is cleared first. */
  let endedByUser = $state(false);
  let ending = $state(false);

  let term: Terminal | null = null;
  let fit: FitAddon | null = null;
  let ws: WebSocket | null = null;
  let resizeObs: ResizeObserver | null = null;
  const encoder = new TextEncoder();

  function socketUrl(cols: number, rows: number): string {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const path = `/api/repos/${encodeURIComponent(repo)}/reviews/${reviewNumber}/agent/terminal`;
    return `${proto}://${location.host}${path}?cols=${cols}&rows=${rows}`;
  }

  function sendResize() {
    if (!term || !ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
  }

  function refit() {
    // A hidden panel measures as 0×0; fitting then would shrink the
    // agent's terminal to the minimum. Wait until it is visible.
    if (!fit || !hostEl || hostEl.clientWidth === 0 || hostEl.clientHeight === 0) return;
    fit.fit();
    sendResize();
  }

  function connect() {
    if (!term) return;
    ws?.close();
    if (endedByUser) {
      term.reset();
      endedByUser = false;
    }
    status = 'connecting';
    detail = '';
    const socket = new WebSocket(socketUrl(term.cols, term.rows));
    socket.binaryType = 'arraybuffer';
    ws = socket;
    socket.onopen = () => {
      if (ws !== socket) return;
      status = 'connected';
      refit();
      registerPaster((text) => {
        term?.paste(text);
        term?.focus();
      });
    };
    socket.onmessage = (ev) => {
      if (ws !== socket || !term) return;
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg?.type === 'hello' && typeof msg.terminal === 'string') {
            terminalName = msg.terminal;
          }
        } catch {
          /* ignore malformed control frames */
        }
        return;
      }
      term.write(new Uint8Array(ev.data as ArrayBuffer));
    };
    socket.onerror = () => {
      if (ws !== socket) return;
      status = 'error';
      detail = 'Could not reach the agent terminal. Is kata running with --agent-terminal and is `hc` on its PATH?';
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      registerPaster(null);
      if (status !== 'error') status = 'ended';
    };
  }

  /** Kill the review's agent terminal. Its `hc attach` then exits, so
   *  the socket closes and the panel shows the ended state. */
  async function endSession() {
    if (!confirm('End this review\'s agent session? Its conversation will be lost.')) return;
    ending = true;
    try {
      await api.endAgentSession(repo, reviewNumber);
      endedByUser = true;
      ws?.close();
      status = 'ended';
    } catch (e) {
      detail = `Could not end the session: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      ending = false;
    }
  }

  onMount(() => {
    if (!hostEl) return;
    term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      scrollback: 5000,
      allowProposedApi: true,
      macOptionIsMeta: true,
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostEl);
    term.onData((d) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(encoder.encode(d));
    });
    term.onBinary((d) => {
      if (ws?.readyState !== WebSocket.OPEN) return;
      const bytes = new Uint8Array(d.length);
      for (let i = 0; i < d.length; i++) bytes[i] = d.charCodeAt(i) & 0xff;
      ws.send(bytes);
    });
    resizeObs = new ResizeObserver(() => refit());
    resizeObs.observe(hostEl);
    refit();
    connect();
  });

  onDestroy(() => {
    registerPaster(null);
    resizeObs?.disconnect();
    ws?.close();
    term?.dispose();
  });

  // Re-fit when the panel is shown again (it may have been resized,
  // or the window changed, while hidden).
  $effect(() => {
    if (agent.open) {
      requestAnimationFrame(() => {
        refit();
        term?.focus();
      });
    }
  });

  // ---- width: drag the left edge; remembered per browser ----------
  const WIDTH_KEY = 'kata.agentPanelWidth';
  const MIN_W = 360;
  /** Leave the review at least this wide: about where kata's header
   *  runs out of things it can compact (see App.svelte's squeeze). */
  const MIN_REVIEW_W = 720;

  function applyWidth(px: number) {
    const max = Math.max(MIN_W, window.innerWidth - MIN_REVIEW_W);
    const w = Math.round(Math.min(Math.max(px, MIN_W), max));
    document.documentElement.style.setProperty('--agent-panel-w', `${w}px`);
    return w;
  }

  onMount(() => {
    try {
      const saved = Number(localStorage.getItem(WIDTH_KEY));
      if (saved > 0) applyWidth(saved);
    } catch {
      /* storage unavailable: keep the default width */
    }
  });

  let dragging = $state(false);
  function startDrag(e: PointerEvent) {
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    dragging = true;
    let last = 0;
    const move = (ev: PointerEvent) => {
      last = applyWidth(window.innerWidth - ev.clientX);
    };
    const up = () => {
      dragging = false;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      if (last > 0) {
        try {
          localStorage.setItem(WIDTH_KEY, String(last));
        } catch {
          /* not remembered; fine */
        }
      }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  /** Keep kata's single-key shortcuts (j/k/n/p, `/`, `?`) from firing
   *  while typing to the agent. xterm has already handled the key on
   *  its own textarea by the time the event bubbles here. */
  function stopKeys(e: KeyboardEvent) {
    e.stopPropagation();
  }
</script>

<aside class="agent-panel" class:hidden={!agent.open} class:dragging aria-label="Agent terminal">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="resize-handle" title="Drag to resize" onpointerdown={startDrag}></div>
  <header class="agent-header">
    <span class="title">Agent</span>
    <span class="state state-{status}">
      {#if status === 'connecting'}connecting…{:else if status === 'connected'}connected{:else if status === 'ended'}session ended{:else}error{/if}
    </span>
    {#if terminalName}
      <code class="attach-hint" title="Pick this session up in any terminal">hc attach {terminalName}</code>
    {/if}
    <span class="spacer"></span>
    {#if status === 'ended' || status === 'error'}
      <button type="button" class="hdr-btn" onclick={connect}>
        {endedByUser ? 'Start new session' : 'Reconnect'}
      </button>
    {:else if status === 'connected'}
      <button
        type="button"
        class="hdr-btn"
        title="Stop this review's agent; a new session starts on the next connect"
        disabled={ending}
        onclick={endSession}
      >End session</button>
    {/if}
    <button
      type="button"
      class="hdr-btn"
      title="Hide (the agent keeps running)"
      aria-label="Hide agent panel"
      onclick={() => (agent.open = false)}
    >✕</button>
  </header>
  {#if detail}
    <p class="detail" role="alert">{detail}</p>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="term-host" bind:this={hostEl} onkeydown={stopKeys} onkeyup={stopKeys}></div>
</aside>

{#if !agent.open}
  <button type="button" class="agent-fab" onclick={() => (agent.open = true)} title="Show the agent terminal">
    ✦ Agent
  </button>
{/if}

<style>
  .agent-panel {
    position: fixed;
    /* Full height: the body's right margin (below) narrows the app
     * header too, so the panel owns the whole right edge. */
    top: 0;
    right: 0;
    bottom: 0;
    width: var(--agent-panel-w, min(42vw, 720px));
    min-width: 360px;
    z-index: 20;
    display: flex;
    flex-direction: column;
    background: #1e1e1e;
    border-left: 1px solid var(--border);
    box-shadow: -4px 0 16px rgba(0, 0, 0, 0.18);
  }
  .resize-handle {
    position: absolute;
    left: -3px;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    z-index: 1;
  }
  .resize-handle:hover,
  .agent-panel.dragging .resize-handle {
    background: var(--link);
    opacity: 0.5;
  }
  /* xterm's canvas would otherwise swallow pointer moves mid-drag. */
  .agent-panel.dragging .term-host {
    pointer-events: none;
  }
  .agent-panel.hidden {
    /* Keep the element (and its terminal + socket) alive; just take
     * it off screen. */
    display: none;
  }
  .agent-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    color: var(--text);
  }
  .title {
    font-weight: 600;
  }
  .state {
    color: var(--text-muted, #888);
  }
  .state-connected {
    color: var(--added-text, #2da44e);
  }
  .state-error {
    color: var(--danger-text, #cf222e);
  }
  .attach-hint {
    font-size: 11px;
    opacity: 0.8;
    user-select: all;
  }
  .spacer {
    flex: 1;
  }
  .hdr-btn {
    background: transparent;
    border: 1px solid var(--border);
    border-radius: 4px;
    color: var(--text);
    font-size: 12px;
    padding: 2px 8px;
    cursor: pointer;
  }
  .hdr-btn:hover {
    background: var(--link-bg);
    color: var(--link);
  }
  .detail {
    margin: 0;
    padding: 6px 10px;
    font-size: 12px;
    color: var(--danger-text, #cf222e);
    background: var(--bg-elevated);
  }
  .term-host {
    flex: 1;
    min-height: 0;
    padding: 4px 0 0 6px;
  }
  .agent-fab {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 20;
    padding: 8px 14px;
    border-radius: 18px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 13px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
    cursor: pointer;
  }
  .agent-fab:hover {
    color: var(--link);
  }
  /* Leave room for the docked panel so it doesn't cover the diff. */
  :global(body.agent-panel-open) {
    margin-right: var(--agent-panel-w, min(42vw, 720px));
  }
</style>
