<script setup lang="ts">
// The studio and the watch page: the host's video, the product card, the
// pinned comment, the checkout sheet and the comments. The .client suffix
// keeps it, and @purpleume/rtc, out of server rendering.
import { PRODUCTS, formatPrice } from '#shared/products';

const props = defineProps<{ role: 'host' | 'viewer'; name: string }>();
const { room, status, card, comments, pinned, checkout, note, view, show, comment, pin, buy, resumePlayback } = useLiveShow(props.role, props.name);

const text = ref('');
function send() {
  const t = text.value.trim();
  if (!t) return;
  text.value = '';
  void comment(t);
}
</script>

<template>
  <p v-if="!room || !view" role="status">{{ status }}</p>
  <div v-else :class="role">
    <p id="status" role="status">
      {{ view.reconnecting ? 'Reconnecting...' : status }} {{ view.watching }} watching
      <span v-if="note" class="note">{{ note }}</span>
    </p>
    <div class="layout">
      <section class="player">
        <MediaTrack v-if="view.camera?.track && !view.camera.muted" :track="view.camera.track" />
        <div v-else class="no-video">{{ view.host ? 'Camera off' : 'The show starts soon' }}</div>
        <MediaTrack v-if="view.host && !view.host.isLocal && view.microphone?.track" :track="view.microphone.track" />
        <p v-if="pinned" id="pinned" class="pinned">
          Pinned: <b>{{ pinned.from }}:</b> {{ pinned.text }}
        </p>
        <div v-if="card" id="card" class="card">
          <b>{{ card.name }}</b> <span>{{ formatPrice(card) }}</span>
          <span class="stock">{{ card.stock > 0 ? `${card.stock} left · ${card.sold} sold` : 'Sold out' }}</span>
          <button v-if="role === 'viewer'" id="buy" :disabled="card.stock <= 0" @click="checkout = card">Buy</button>
        </div>
        <!-- A sheet over the video: the stream keeps playing behind it. -->
        <div v-if="checkout" class="sheet" role="dialog" aria-label="Checkout">
          <p>{{ checkout.name }}, {{ formatPrice(checkout) }}</p>
          <button id="confirm" @click="buy(checkout)">Place order (demo)</button>
          <button @click="checkout = null">Cancel</button>
        </div>
        <button v-if="view.playbackBlocked" @click="resumePlayback">Play sound</button>
      </section>

      <aside>
        <section v-if="role === 'host'" aria-label="Products">
          <h2>Today's products</h2>
          <ul id="products">
            <li v-for="p in PRODUCTS" :key="p.id">
              {{ p.name }} <button @click="show(p.id)">{{ card?.id === p.id ? 'On screen' : 'Show now' }}</button>
            </li>
          </ul>
        </section>
        <section aria-label="Comments">
          <h2>Comments</h2>
          <ol id="comments">
            <!-- Text is rendered as text: Vue escapes it. -->
            <li v-for="c in comments" :key="c.key">
              <b>{{ c.from }}:</b> {{ c.text }}
              <button v-if="role === 'host' && c.identity !== view.self" @click="pin(c)">Pin</button>
            </li>
          </ol>
          <form id="comment" @submit.prevent="send">
            <input v-model="text" maxlength="200" placeholder="Say something" aria-label="Comment" :disabled="!view.canComment" />
            <button :disabled="!view.canComment || !text.trim()">Send</button>
          </form>
        </section>
      </aside>
    </div>
  </div>
</template>
