import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const KEY_BYTES = 32;

export type SecretEnvelope = {
    alg: 'aes-256-gcm';
    iv: string;
    tag: string;
    ciphertext: string;
};

function getKey(secret: string): Buffer {
    if (!secret) {
        throw new Error(
            'SERVER_CONFIG_ENCRYPTION_KEY is required to encrypt/decrypt config secrets.'
        );
    }
    return createHash('sha256').update(secret, 'utf8').digest().subarray(0, KEY_BYTES);
}

export function encryptValue(value: unknown, secret: string): SecretEnvelope {
    const key = getKey(secret);
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGO, key, iv);
    const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
        alg: 'aes-256-gcm',
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: encrypted.toString('base64')
    };
}

export function decryptValue(envelope: SecretEnvelope, secret: string): unknown {
    const key = getKey(secret);
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

    const decipher = createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
}
