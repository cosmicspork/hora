<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import { api, ApiError, type Entry, type Project, type Proposal } from './lib/api';
  import { dayLabel, formatMinutes } from './lib/time';
  import DraftRow from './DraftRow.svelte';
  import ProposalCard from './ProposalCard.svelte';
  import { Banner, Empty, SectionHeader } from '@tracon/ui/svelte';

  let { today, projects, version, onopen, onchange }: {
    today: string;
    projects: Project[];
    version: number;
    onopen: (entry: Entry) => void;
    onchange: () => void;
  } = $props();

  let drafts = $state<Entry[]>([]);
  let proposals = $state<Proposal[]>([]);
  let loaded = $state(false);
  let error = $state('');
  let busy = $state(false);
  const selected = new SvelteSet<string>();
  const showProject = $derived(projects.length > 1);
  const confirmable = $derived(drafts.filter((d) => !d.running));
  const dates = $derived([...new Set(drafts.map((d) => d.date))]);
  const selectedMinutes = $derived(
    drafts.filter((d) => selected.has(d.id)).reduce((sum, d) => sum + (d.minutes ?? 0), 0)
  );

  $effect(() => {
    void version;
    api.proposals({ state: 'pending' })
      .then((list) => (proposals = list))
      .catch((e) => (error = e instanceof ApiError ? e.message : String(e)));
    api.list({ from: '2000-01-01', to: today, state: 'draft' })
      .then((list) => {
        drafts = list;
        loaded = true;
        for (const id of [...selected]) if (!list.some((d) => d.id === id)) selected.delete(id);
      })
      .catch((e) => (error = e instanceof ApiError ? e.message : String(e)));
  });

  function toggleAll(checked: boolean) {
    selected.clear();
    if (checked) for (const d of confirmable) selected.add(d.id);
  }

  async function act(job: () => Promise<unknown>) {
    error = '';
    busy = true;
    try {
      await job();
      onchange();
    } catch (e) {
      error = e instanceof ApiError ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function confirm(list: Entry[]) {
    return act(async () => {
      await api.confirm(list.map((d) => ({ id: d.id, version: d.version })));
      for (const d of list) selected.delete(d.id);
    });
  }

  const confirmSelected = () => confirm(drafts.filter((d) => selected.has(d.id)));
</script>

<div class="phead">
  <h2>Drafts</h2>
  <span class="note">Entries agents proposed. Check them against their refs, edit what's off, then confirm.</span>
  <span class="grow"></span>
  {#if confirmable.length}
    <label class="check">
      <input class="ck" type="checkbox" checked={selected.size > 0 && selected.size === confirmable.length} onchange={(e) => toggleAll(e.currentTarget.checked)} />
      All
    </label>
    <button class="btn p" disabled={!selected.size || busy} onclick={confirmSelected}>
      Confirm {selected.size || ''}{selected.size ? ` (${formatMinutes(selectedMinutes)})` : ''}
    </button>
  {/if}
</div>
{#if error}<Banner tone="crit" role="alert">{error}</Banner>{/if}
{#if proposals.length}
  <section class="proposals">
    <SectionHeader variant="pill" detail={proposals.length} hint="to confirmed entries · accepting applies the change as your edit">proposed changes</SectionHeader>
    <ul class="entries">
      {#each proposals as proposal (proposal.id)}
        <ProposalCard {proposal} {onopen} {onchange} />
      {/each}
    </ul>
  </section>
{/if}
{#if loaded && !drafts.length}<Empty>No drafts waiting.</Empty>{/if}

{#each dates as day (day)}
  {@const list = drafts.filter((d) => d.date === day)}
  <section class="day">
    <SectionHeader variant="pill" tag="h3" detail={list.length} hint={day.slice(0, 4)}>{dayLabel(day)}</SectionHeader>
    <ul class="entries">
      {#each list as entry (entry.id)}
        <DraftRow
          {entry}
          {showProject}
          {busy}
          selected={selected.has(entry.id)}
          onselect={(checked) => (checked ? selected.add(entry.id) : selected.delete(entry.id))}
          onopen={() => onopen(entry)}
          onconfirm={() => confirm([entry])}
          onreject={() => act(() => api.remove(entry.id, entry.version))}
        />
      {/each}
    </ul>
  </section>
{/each}

<style>
  .proposals { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }
</style>
