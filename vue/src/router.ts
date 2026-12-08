import { createRouter, createWebHistory } from 'vue-router';

import CallView from './views/CallView.vue';
import JoinView from './views/JoinView.vue';

// /call/:room is a real path: on Vercel, vercel.json sends it to index.html;
// on Render and on your computer, server/index.ts does.
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'join', component: JoinView },
    { path: '/call/:room', name: 'call', component: CallView, props: true },
  ],
});
