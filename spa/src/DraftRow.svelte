<script lang="ts">
  // A draft as Tracon's queue row: start time | the selection box | what it
  // is and its facts | the answers in their fixed slots (open, reject,
  // confirm), so Confirm sits where Allow does on Tracon's Home.
  import type { Entry } from './lib/api';
  import { who } from './lib/format';
  import { clock, elapsedMinutes, foreignOffset, formatMinutes } from './lib/time';

  let {
    entry,
    showProject,
    selected,
    busy,
    onselect,
    onopen,
    onconfirm,
    onreject
  }: {
    entry: Entry;
    showProject: boolean;
    selected: boolean;
    busy: boolean;
    onselect: (checked: boolean) => void;
    onopen: () => void;
    onconfirm: () => void;
    onreject: () => void;
  } = $props();

  const offset = $derived(foreignOffset(entry.started_at));
  const warnings = $derived((entry.warnings ?? []).filter((w) => w.code !== 'untimed'));
  const minutes = $derived(entry.minutes ?? (entry.started_at ? elapsedMinutes(entry.started_at) : 0));
</script>

<!-- Amber: a draft waits on you. A running one can't be confirmed yet, so it is the timer's green. -->
<li class="qrow gutter draft {entry.running ? 'tone-ok' : 'tone-wait'}">
  <span class="age" title={entry.started_at ? `Recorded at ${entry.started_at}` : 'No start time'}>
    {entry.started_at ? clock(entry.started_at) : '–'}
  </span>
  <span class="gi">
    {#if !entry.running}
      <input class="ck" type="checkbox" checked={selected} aria-label="Select" onchange={(e) => onselect(e.currentTarget.checked)} />
    {:else}<span aria-hidden="true">●</span>{/if}
  </span>
  <div class="body">
    <button class="ti what" type="button" onclick={onopen} title="Open the entry">
      {#if showProject}<em>{entry.project_name}</em>{/if}{entry.description}
    </button>
    <div class="qrow-meta">
      <span>{entry.started_at && entry.ended_at ? `${clock(entry.started_at)}–${clock(entry.ended_at)} · ` : ''}{formatMinutes(minutes)}{entry.running ? ' running' : ''}</span>
      {#if offset}<span title="Recorded at UTC{offset}">UTC{offset}</span>{/if}
      <span title="by {entry.author}">draft · {who(entry.author)}</span>
      {#if !entry.billable}<span>non-billable</span>{/if}
      {#each entry.refs as ref (ref)}<span class="ref">{ref}</span>{/each}
      {#if entry.pending_proposals}<span class="draft-text" title="An agent proposed a change">proposal{entry.pending_proposals > 1 ? `s ${entry.pending_proposals}` : ''}</span>{/if}
      {#if warnings.length}<span title={warnings.map((w) => w.message).join('\n')}>⚠ {warnings.length}</span>{/if}
    </div>
  </div>
  <div class="side">
    <div class="slots">
      <span class="slot"><button class="lnk" type="button" onclick={onopen}>Open</button></span>
      <span class="slot"><button class="lnk d" type="button" disabled={busy} onclick={onreject} title="Delete this draft; it stays in history">Reject</button></span>
      <span class="slot">{#if !entry.running}<button class="btn p" type="button" disabled={busy} onclick={onconfirm}>Confirm</button>{/if}</span>
    </div>
  </div>
</li>

<style>
  .body { min-width: 0; }
  .what {
    display: block;
    width: 100%;
    border: 0;
    background: transparent;
    color: inherit;
    padding: 0;
    text-align: left;
    cursor: pointer;
  }
  .what:hover { text-decoration: underline; }
  .gi { display: flex; justify-content: center; padding-top: 2px; }
  .gi .ck { margin: 0; }
  .ref { color: var(--dim); }
</style>
