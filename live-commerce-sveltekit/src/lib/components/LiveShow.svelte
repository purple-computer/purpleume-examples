<script lang="ts">
  // The studio and the watch page: the host's video, the product card, the
  // pinned comment, the checkout sheet and the comments. The show starts in
  // onMount, which runs in the browser only, and ends in its cleanup.
  import { onMount } from 'svelte';

  import { track } from '#lib/attach.ts';
  import { LiveShow, type Role } from '#lib/live-show.svelte.ts';
  import { PRODUCTS, formatPrice } from '#lib/products.ts';

  let { role, name }: { role: Role; name: string } = $props();

  // svelte-ignore state_referenced_locally
  const live = new LiveShow(role, name);
  // The view is rebuilt on every room event. These change only when the track
  // itself changes, so the elements are not detached and attached again.
  const camera = $derived(live.view?.camera);
  const microphone = $derived(live.view?.microphone);
  let text = $state('');

  onMount(() => {
    void live.join();
    return live.leave;
  });

  function send(e: SubmitEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    text = '';
    void live.comment(t);
  }
</script>

{#if !live.connected || !live.view}
  <p role="status">{live.status}</p>
{:else}
  {@const view = live.view}
  <div class={role}>
    <p id="status" role="status">
      {view.reconnecting ? 'Reconnecting...' : live.status}
      {view.watching} watching
      {#if live.note}<span class="note">{live.note}</span>{/if}
    </p>
    <div class="layout">
      <section class="player">
        {#if camera}
          <video {@attach track(camera)} playsinline muted data-source="camera"></video>
        {:else}
          <div class="no-video">{view.host ? 'Camera off' : 'The show starts soon'}</div>
        {/if}
        {#if microphone}
          <audio {@attach track(microphone)}></audio>
        {/if}
        {#if live.pinned}
          <p id="pinned" class="pinned">Pinned: <b>{live.pinned.from}:</b> {live.pinned.text}</p>
        {/if}
        {#if live.card}
          {@const card = live.card}
          <div id="card" class="card">
            <b>{card.name}</b> <span>{formatPrice(card)}</span>
            <span class="stock">{card.stock > 0 ? `${card.stock} left · ${card.sold} sold` : 'Sold out'}</span>
            {#if role === 'viewer'}
              <button id="buy" disabled={card.stock <= 0} onclick={() => (live.checkout = card)}>Buy</button>
            {/if}
          </div>
        {/if}
        {#if live.checkout}
          {@const item = live.checkout}
          <!-- A sheet over the video: the stream keeps playing behind it. -->
          <div class="sheet" role="dialog" aria-label="Checkout">
            <p>{item.name}, {formatPrice(item)}</p>
            <button id="confirm" onclick={() => live.buy(item)}>Place order (demo)</button>
            <button onclick={() => (live.checkout = null)}>Cancel</button>
          </div>
        {/if}
        {#if view.playbackBlocked}
          <button onclick={live.resumePlayback}>Play sound</button>
        {/if}
      </section>

      <aside>
        {#if role === 'host'}
          <section aria-label="Products">
            <h2>Today's products</h2>
            <ul id="products">
              {#each PRODUCTS as p (p.id)}
                <li>{p.name} <button onclick={() => live.show(p.id)}>{live.card?.id === p.id ? 'On screen' : 'Show now'}</button></li>
              {/each}
            </ul>
          </section>
        {/if}
        <section aria-label="Comments">
          <h2>Comments</h2>
          <ol id="comments">
            <!-- Text is rendered as text: Svelte escapes it. -->
            {#each live.comments as c (c.key)}
              <li>
                <b>{c.from}:</b>
                {c.text}
                {#if role === 'host' && c.identity !== view.self}
                  <button onclick={() => live.pin(c)}>Pin</button>
                {/if}
              </li>
            {/each}
          </ol>
          <form id="comment" onsubmit={send}>
            <input bind:value={text} maxlength="200" placeholder="Say something" aria-label="Comment" disabled={!view.canComment} />
            <button disabled={!view.canComment || !text.trim()}>Send</button>
          </form>
        </section>
      </aside>
    </div>
  </div>
{/if}
