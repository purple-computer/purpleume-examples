import { defineConfig } from 'vite';
import laravel from 'laravel-vite-plugin';

export default defineConfig({
    plugins: [
        laravel({
            input: ['resources/js/rtc.js', 'resources/js/agent.js'],
            refresh: true,
        }),
    ],
    build: {
        rollupOptions: {
            // Keep the exports of resources/js/rtc.js: the widget imports the
            // SDK from that file (an application build drops them otherwise).
            preserveEntrySignatures: 'exports-only',
        },
    },
    server: {
        watch: {
            ignored: ['**/storage/framework/views/**'],
        },
    },
});
