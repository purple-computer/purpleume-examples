// Vercel function: https://<your-app>.vercel.app/mcp (vercel.json routes /mcp here).
import { handleMcp } from '../src/http.js';

export const POST = (request) => handleMcp(request);
export const GET = (request) => handleMcp(request);
export const DELETE = (request) => handleMcp(request);
