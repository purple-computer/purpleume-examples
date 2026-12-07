// `npm run dev`: the token server and the Vite dev server in one process.
import './server/token-server.mjs';
import { createServer } from 'vite';

const vite = await createServer();
await vite.listen();
vite.printUrls();
console.log('Open the page in two tabs and click Join in both.');
