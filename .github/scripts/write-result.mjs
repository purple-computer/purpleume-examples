// write-result.mjs <out.json> <folder> <exit code> [check ...]: the result of
// check-sample.sh for one folder. ok is true when the checks exited 0 and at
// least one check ran.
import { writeFileSync } from 'node:fs';

const [out, folder, code, ...ran] = process.argv.slice(2);
const result = {
  folder,
  ran,
  ok: code === '0' && ran.length > 0,
  sha: process.env.GITHUB_SHA || '',
  run: process.env.GITHUB_RUN_ID || '',
};
writeFileSync(out, JSON.stringify(result) + '\n');
