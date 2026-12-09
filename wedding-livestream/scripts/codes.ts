// Prints the invitation link of every household in lib/guests.ts. Print them
// on the invitations, or send them with your invitation e-mails.
//   npm run codes -- https://your-host
import { codeFor, HOUSEHOLDS } from '../lib/guests';

try {
  process.loadEnvFile('.env.local');
} catch {
  // No .env.local: the variables come from the environment.
}

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
for (const h of HOUSEHOLDS) console.log(`${h.name.padEnd(32)} ${base}/w/${codeFor(h.id)}`);
