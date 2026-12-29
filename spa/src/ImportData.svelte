<script lang="ts">
  import { api, ApiError } from './lib/api';
  import { Banner } from '@tracon/ui/svelte';

  let { onchange }: { onchange: () => void } = $props();
  let error = $state('');
  let busy = $state(false);

  async function load(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    error = '';
    busy = true;
    try {
      await api.importData(await file.text());
      onchange();
    } catch (e) {
      error = e instanceof ApiError ? e.message : String(e);
    } finally {
      busy = false;
      input.value = '';
    }
  }
</script>

<section class="add-project card">
  <h3>Bring your data</h3>
  {#if error}<Banner tone="crit" role="alert">{error}</Banner>{/if}
  <label class="field"><span>File</span><input class="input" type="file" accept=".json,application/json" disabled={busy} onchange={(e) => load(e.currentTarget)} /></label>
  <p class="note">The file <code>hora export --data &lt;dir&gt; --json</code> wrote. It brings projects, entries with their history, proposals and the time zone, and only goes into an empty hora.</p>
</section>
