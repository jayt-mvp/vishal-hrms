import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { KMSClient, EncryptCommand, DecryptCommand, GenerateMacCommand } from '@aws-sdk/client-kms';
import { config } from './config.ts';

/**
 * Field-level encryption for PII (Aadhaar, bank account, device credentials) – plan.md 3.3.
 * AWS: KMS symmetric key; HMAC via a KMS HMAC_256 key (no secret to manage).
 * Local: AES-256-GCM + HMAC-SHA256 with keys from .env.
 */
const kms = config.cryptoMode === 'kms' ? new KMSClient({ region: config.region }) : null;
const localKey = createHash('sha256').update(config.localCryptoKey).digest();

export async function encryptField(plain: string, purpose: string): Promise<string> {
  if (kms) {
    const out = await kms.send(
      new EncryptCommand({ KeyId: config.piiKeyId, Plaintext: Buffer.from(plain), EncryptionContext: { purpose } }),
    );
    return 'kms:' + Buffer.from(out.CiphertextBlob!).toString('base64');
  }
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', localKey, iv);
  c.setAAD(Buffer.from(purpose));
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'local:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}

export async function decryptField(cipher: string, purpose: string): Promise<string> {
  const [scheme, b64] = cipher.split(':', 2);
  const buf = Buffer.from(b64, 'base64');
  if (scheme === 'kms') {
    if (!kms) throw new Error('KMS ciphertext but CRYPTO_MODE is local');
    const out = await kms.send(new DecryptCommand({ CiphertextBlob: buf, EncryptionContext: { purpose } }));
    return Buffer.from(out.Plaintext!).toString('utf8');
  }
  const d = createDecipheriv('aes-256-gcm', localKey, buf.subarray(0, 12));
  d.setAAD(Buffer.from(purpose));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

/** Deterministic keyed hash, used for duplicate detection (e.g. Aadhaar) without storing the number as a key. */
export async function hmac(value: string): Promise<string> {
  if (kms) {
    const out = await kms.send(
      new GenerateMacCommand({ KeyId: config.hmacKeyId, MacAlgorithm: 'HMAC_SHA_256', Message: Buffer.from(value) }),
    );
    return Buffer.from(out.Mac!).toString('hex');
  }
  return createHmac('sha256', config.hmacSecret).update(value).digest('hex');
}
