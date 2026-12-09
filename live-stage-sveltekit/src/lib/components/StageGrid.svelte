<script lang="ts">
  // The video tiles of everyone on stage, shared by the viewer's page and the
  // host's page.
  import type { Room } from '@purpleume/rtc';

  import { moderationPaused, onStage } from '#lib/stage-view.ts';
  import StageTile from './StageTile.svelte';

  let { room, version, empty }: { room: Room; version: number; empty: string } = $props();

  const view = $derived.by(() => {
    void version;
    return { people: onStage(room), paused: moderationPaused(room) };
  });
</script>

{#if view.people.length === 0}
  <p class="empty">{empty}</p>
{:else}
  {#if view.paused}
    <p role="status" class="paused">Moderation is paused, so video on this stage is not being checked right now.</p>
  {/if}
  <div class="stage stage-{Math.min(view.people.length, 4)}">
    {#each view.people as p (p.sid)}
      <StageTile {room} participant={p} {version} />
    {/each}
  </div>
{/if}
