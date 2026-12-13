// The production server. It does what react-router-serve does, and also trusts
// the proxy in front of it. React Router refuses a form from another origin, so
// behind a proxy that ends HTTPS it has to know the address the visitor used:
// Express takes it from X-Forwarded-Proto and X-Forwarded-Host.
import { createRequestHandler } from '@react-router/express';
import express from 'express';

import * as build from './build/server/index.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use('/assets', express.static('build/client/assets', { immutable: true, maxAge: '1y' }));
app.use(express.static('build/client', { maxAge: '1h' }));
app.use(createRequestHandler({ build, mode: process.env.NODE_ENV }));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`http://localhost:${port}`));
