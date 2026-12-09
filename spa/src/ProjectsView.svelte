<script lang="ts">
  import { api, ApiError, type Project } from './lib/api';
  import { Banner } from '@tracon/ui/svelte';

  let { projects, onchange }: { projects: Project[]; onchange: () => void } = $props();

  let slug = $state('');
  let name = $state('');
  let client = $state('');
  let billable = $state(true);
  let error = $state('');

  function slugify(text: string) {
    return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  async function run(job: () => Promise<unknown>) {
    error = '';
    try {
      await job();
      onchange();
      return true;
    } catch (e) {
      error = e instanceof ApiError ? e.message : String(e);
      return false;
    }
  }

  async function add() {
    const ok = await run(() =>
      api.createProject({ slug: slug || slugify(name), name, client: client || undefined, billable_default: billable })
    );
    if (ok) {
      slug = name = client = '';
      billable = true;
    }
  }
</script>

<div class="phead"><h2>Projects</h2></div>
{#if error}<Banner tone="crit" role="alert">{error}</Banner>{/if}

<table class="projects on-s1">
  <thead><tr><th>Name</th><th>Slug</th><th>Client</th><th>Billable by default</th><th></th></tr></thead>
  <tbody>
    {#each projects as p (p.slug)}
      <tr class:archived={p.archived}>
        <td>
          <input class="input" value={p.name} aria-label="Name"
            onchange={(e) => run(() => api.updateProject({ slug: p.slug, version: p.version, name: e.currentTarget.value }))} />
        </td>
        <td><code>{p.slug}</code></td>
        <td>
          <input class="input" value={p.client ?? ''} aria-label="Client"
            onchange={(e) => run(() => api.updateProject({ slug: p.slug, version: p.version, client: e.currentTarget.value }))} />
        </td>
        <td>
          <input class="ck" type="checkbox" checked={p.billable_default} aria-label="Billable by default"
            onchange={(e) => run(() => api.updateProject({ slug: p.slug, version: p.version, billable_default: e.currentTarget.checked }))} />
        </td>
        <td>
          <button class="lnk" onclick={() => run(() => api.updateProject({ slug: p.slug, version: p.version, archived: !p.archived }))}>
            {p.archived ? 'Restore' : 'Archive'}
          </button>
        </td>
      </tr>
    {/each}
  </tbody>
</table>

<form class="add-project card" onsubmit={(e) => { e.preventDefault(); add(); }}>
  <h3>Add a project</h3>
  <label class="field"><span>Name</span><input class="input" bind:value={name} required placeholder="Acme" /></label>
  <label class="field"><span>Slug</span><input class="input mono" bind:value={slug} placeholder={slugify(name) || 'acme'} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
  <label class="field"><span>Client</span><input class="input" bind:value={client} /></label>
  <label class="check"><input class="ck" type="checkbox" bind:checked={billable} /> Billable by default</label>
  <button class="btn p">Add</button>
  <p class="note">The slug is how agents and exports name the project, and it never changes.</p>
</form>
