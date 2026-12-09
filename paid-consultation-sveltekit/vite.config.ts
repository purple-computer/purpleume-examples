import adapterNode from '@sveltejs/adapter-node';
import adapterVercel from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    sveltekit({
      compilerOptions: {
        // Runes everywhere in this project.
        runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true),
      },
      // Vercel sets VERCEL=1 while it builds: functions there, a Node server
      // (build/, `node build`) everywhere else, including the Dockerfile.
      adapter: process.env.VERCEL ? adapterVercel() : adapterNode(),
    }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
  },
});
