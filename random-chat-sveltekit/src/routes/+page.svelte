<script lang="ts">
  // The rules render on the server like any SvelteKit page. ChatRoom, which
  // uses the camera, appears only after the click, in the browser.
  import ChatRoom from '#lib/components/ChatRoom.svelte';

  let agreed = $state(false);
</script>

{#if agreed}
  <ChatRoom />
{:else}
  <!-- Replace these rules with your own terms of use and age check. -->
  <section class="rules">
    <p>You will be paired with a random person for a video call. Before you start:</p>
    <ul>
      <li>You must be 18 or older.</li>
      <li>No nudity, sexual content, violence or anything dangerous. Video is checked automatically and flagged video is hidden.</li>
      <li>Press Report if someone breaks the rules. People who are reported or flagged are removed.</li>
    </ul>
    <button id="agree" type="button" onclick={() => (agreed = true)}>I am 18 or older and agree</button>
  </section>
{/if}
