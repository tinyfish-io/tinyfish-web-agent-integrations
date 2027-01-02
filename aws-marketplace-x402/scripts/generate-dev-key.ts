import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Generates an EC P-256 (ES256) private key in PEM format for local testing.
 * AWS Marketplace Agentic Commerce requires EC keys (P-256, P-384, or P-521)
 * and rejects RSA keys.
 *
 * NEVER commit the generated PEM file to source control.
 */
const outPath = resolve(process.cwd(), process.argv[2] || '.dev-quote-key.pem');
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

writeFileSync(outPath, pem, { mode: 0o600 });
console.log(`Wrote EC P-256 dev signing key to ${outPath} (mode 0600). Do not commit this file.`);
