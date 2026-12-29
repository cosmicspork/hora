<script lang="ts">
  import { api, ApiError, type AppState } from './lib/api';
  import { Banner } from '@tracon/ui/svelte';

  let { app, onchange }: { app: AppState; onchange: () => void } = $props();

  // The page's own zone list, for suggestions; hora checks the name itself.
  const zones: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;

  let name = $state('');
  let error = $state('');

  async function save(timezone: string | null) {
    error = '';
    try {
      await api.setTimezone(timezone);
      name = '';
      onchange();
    } catch (e) {
      error = e instanceof ApiError ? e.message : String(e);
    }
  }
</script>

<form class="add-project card timezone" onsubmit={(e) => { e.preventDefault(); save(name); }}>
  <h3>Time zone</h3>
  {#if error}<Banner tone="crit" role="alert">{error}</Banner>{/if}
  <p class="note">
    {#if app.timezone_source === 'setting'}
      Local time is <strong>{app.timezone}</strong> (UTC{app.utc_offset}).
    {:else if app.timezone_required}
      Not set. hora records no time until it is.
    {:else}
      Not set. hora uses the host's zone, {app.timezone ?? 'unnamed'} (UTC{app.utc_offset}).
      {#if app.utc_offset === '+00:00'}Set a zone, or times are recorded in UTC.{/if}
    {/if}
    Changing it doesn't change entries already recorded.
  </p>
  <label class="field"><span>Zone</span><input class="input" bind:value={name} list="hora-zones" required placeholder={browser || 'Asia/Kolkata'} /></label>
  <datalist id="hora-zones">
    {#each zones as zone (zone)}<option value={zone}></option>{/each}
  </datalist>
  <button class="btn p">Set</button>
  {#if browser && app.timezone !== browser}
    <button type="button" class="lnk" onclick={() => save(browser)}>Use this browser's, {browser}</button>
  {/if}
  {#if app.timezone_source === 'setting' && !app.timezone_required}
    <button type="button" class="lnk" onclick={() => save(null)}>Use the host's</button>
  {/if}
</form>
