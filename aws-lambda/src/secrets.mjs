// Reads a secret from AWS Secrets Manager once per Lambda container.
//
// Code outside the handler runs once when a container starts (a cold start);
// the promise is kept in module scope, so warm invocations reuse the value and
// make no call to Secrets Manager. On your computer (sam local invoke, tests),
// the plain environment variable is used instead when it is set.
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

let client;
const cache = new Map();

/**
 * The value of the secret whose ARN is in `process.env[arnVar]`, or the plain
 * value of `process.env[plainVar]` when that is set (local runs only).
 */
export function loadSecret(arnVar, plainVar) {
  if (!cache.has(arnVar)) {
    const p = (async () => {
      const plain = process.env[plainVar];
      if (plain) return plain;
      const arn = process.env[arnVar];
      if (!arn) throw new Error(`Set ${arnVar} (template.yaml does) or ${plainVar} for a local run`);
      client ??= new SecretsManagerClient({});
      const out = await client.send(new GetSecretValueCommand({ SecretId: arn }));
      const value = (out.SecretString ?? '').trim();
      if (!value) throw new Error(`The secret in ${arnVar} is empty`);
      return value;
    })();
    // A failed read is not cached: the next invocation tries again.
    p.catch(() => cache.delete(arnVar));
    cache.set(arnVar, p);
  }
  return cache.get(arnVar);
}
