<script lang="ts">
  import { api, ApiError, type Entry, type Proposal } from './lib/api';
  import { fieldLabel, showField, who } from './lib/format';
  import { clock, dayLabel, formatMinutes } from './lib/time';
  import { Banner } from '@tracon/ui/svelte';

  let { proposal, onopen, onchange }: {
    proposal: Proposal;
    onopen: (entry: Entry) => void;
    onchange: () => void;
  } = $props();

  let note = $state('');
  let busy = $state(false);
  let error = $state('');

  const entry = $derived(proposal.entry);
  const deleting = $derived(proposal.action === 'delete');

  async function decide(accept: boolean) {
    error = '';
    busy = true;
    try {
      const text = note.trim() || undefined;
      await (accept ? api.acceptProposal(proposal.id, text) : api.rejectProposal(proposal.id, text));
      onchange();
    } catch (e) {
      error = e instanceof ApiError ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<!-- Waiting on you: Tracon's queue row with an amber bar and wash, as every
     proposal there. A stale one can only be rejected, so it drops to the quiet
     treatment. The answers sit in the fixed slots: open, reject, accept. -->
<li class="qrow gutter on-s1 proposal {proposal.stale ? 'tone-dim' : 'tone-wait'}">
  <span class="age">{entry.started_at ? clock(entry.started_at) : '–'}</span>
  <span class="gi" aria-hidden="true">{deleting ? '✕' : '±'}</span>
  <div class="body">
    <button class="ti what" type="button" onclick={() => onopen(entry)} title="Open the entry">
      <em>{deleting ? 'delete' : 'change'}</em>{entry.description}
    </button>
    <div class="qrow-meta">
      <span>{dayLabel(entry.date)}</span>
      <span>{entry.started_at && entry.ended_at ? `${clock(entry.started_at)}–${clock(entry.ended_at)} · ` : ''}{entry.minutes ? formatMinutes(entry.minutes) : 'running'}</span>
      <span title="Proposed by {proposal.author}{proposal.session ? ` in Tracon session ${proposal.session}` : ''}{proposal.node ? ` on ${proposal.node}` : ''}">by {who(proposal.author)}</span>
    </div>

    {#if deleting}
      <p class="delete-note">Delete this entry. It stays in history.</p>
    {:else}
      <table class="changes">
        <thead><tr><th>Field</th><th>Now</th><th>Proposed</th></tr></thead>
        <tbody>
          {#each Object.entries(proposal.changes) as [field, [before, after]] (field)}
            <tr><td>{fieldLabel(field)}</td><td>{showField(field, before)}</td><td><strong>{showField(field, after)}</strong></td></tr>
          {/each}
        </tbody>
      </table>
    {/if}
    <p class="reason">“{proposal.reason}”</p>

    {#if proposal.stale}
      <Banner tone="dim">The entry changed after this was proposed, so it can only be rejected.</Banner>
    {/if}
    {#if error}<Banner tone="crit" role="alert">{error}</Banner>{/if}
    <input class="input note-in" bind:value={note} placeholder="Note for the agent (optional)" aria-label="Note" />
  </div>
  <div class="side">
    <div class="slots">
      <span class="slot"><button class="lnk" type="button" onclick={() => onopen(entry)}>Open</button></span>
      <span class="slot"><button class="lnk d" type="button" disabled={busy} onclick={() => decide(false)}>Reject</button></span>
      <span class="slot"><button class="btn p" type="button" disabled={busy || proposal.stale} onclick={() => decide(true)} title="Applied as your edit, with the agent named as proposer">Accept</button></span>
    </div>
  </div>
</li>

<style>
  .body { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .body > .qrow-meta { margin-top: -5px; }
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
  .changes { font-size: 13px; background: transparent; width: auto; }
  .changes td, .changes th { padding: 4px 16px 4px 0; border-color: var(--rule); }
  .reason { margin: 0; color: var(--ink2); font-style: italic; }
  .delete-note { margin: 0; color: var(--crit); }
  .note-in { max-width: 28rem; }
  .side { align-self: start; }
</style>
