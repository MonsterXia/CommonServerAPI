/**
 * Shared verification code service
 * Handles verification code generation, storage, and email sending
 */
import { getEmailManager } from '@/lib/emailManager';
import { getKV } from '@/lib/KV';
import type { Bindings } from '@/index';

type StorageEnv = Pick<Bindings, 'KV'>;
type MailEnv = Pick<Bindings, 'DB' | 'RESEND_API_KEY'>;

export interface VerificationCodeConfig {
    /** KV key prefix for the verification code */
    keyPrefix: string;
    /** TTL in seconds for the verification code */
    ttlSeconds: number;
    /** Email subject */
    emailSubject: string;
    /** React email template component */
    emailTemplate: (code: string) => React.ReactNode;
}

export interface SendVerificationCodeResult {
    success: boolean;
    error?: string;
}

/**
 * Generate a random verification code
 * @param length - Length of the code (default: 6)
 * @returns Random numeric code
 */
export const generateVerificationCode = (length: number = 6): string => {
    if (!Number.isInteger(length) || length < 1 || length > 9) {
        throw new RangeError('Verification code length must be an integer between 1 and 9');
    }
    const min = 10 ** (length - 1);
    const range = 9 * min;
    // Reject the incomplete range at the top to avoid modulo bias.
    const limit = Math.floor(2 ** 32 / range) * range;
    const random = new Uint32Array(1);
    do {
        crypto.getRandomValues(random);
    } while (random[0] >= limit);
    return (min + random[0] % range).toString();
};

/**
 * Generate a random token (for registration flows)
 * @param length - Length of the token (default: 32)
 * @returns Random hex string
 */
export const generateVerificationToken = (length: number = 32): string => {
    const bytes = new Uint8Array(length / 2);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
};

/**
 * SHA-256 hash a value (for storing tokens securely)
 * @param value - Value to hash
 * @returns Hex-encoded hash
 */
export const sha256Hash = async (value: string): Promise<string> => {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
};

/**
 * Constant-time string comparison (to prevent timing attacks)
 * @param left - First string
 * @param right - Second string
 * @returns Whether strings are equal
 */
export const constantTimeEquals = (left: string, right: string): boolean => {
    if (left.length !== right.length) {
        return false;
    }

    let difference = 0;
    for (let index = 0; index < left.length; index += 1) {
        difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
    }
    return difference === 0;
};

/**
 * Check if a verification code already exists for the given key
 * @param key - KV key
 * @returns Whether the code exists
 */
export const checkVerificationCodeExists = async (env: StorageEnv, key: string): Promise<boolean> => {
    const KV = getKV(env);
    const existing = await KV.get(key);
    return existing !== null;
};

/**
 * Store verification code in KV
 * @param key - KV key
 * @param code - Verification code or token hash
 * @param ttlSeconds - TTL in seconds
 */
export const storeVerificationCode = async (
    env: StorageEnv,
    key: string,
    code: string,
    ttlSeconds: number
): Promise<void> => {
    const KV = getKV(env);
    await KV.put(key, code, { expirationTtl: ttlSeconds });
};

/**
 * Retrieve verification code from KV
 * @param key - KV key
 * @returns Stored code or null
 */
export const getVerificationCode = async (env: StorageEnv, key: string): Promise<string | null> => {
    const KV = getKV(env);
    return KV.get(key);
};

/**
 * Delete verification code from KV
 * @param key - KV key
 */
export const deleteVerificationCode = async (env: StorageEnv, key: string): Promise<void> => {
    const KV = getKV(env);
    await KV.delete(key);
};

/**
 * Send verification code via email
 * @param email - Recipient email
 * @param subject - Email subject
 * @param template - React email template
 * @returns Result with success status
 */
export const sendVerificationEmail = async (
    env: MailEnv,
    email: string,
    subject: string,
    template: React.ReactNode
): Promise<SendVerificationCodeResult> => {
    try {
        const result = await getEmailManager(env).sendEmail(email, subject, template);
        if (result.error === null) return { success: true };
    } catch {
        // Mail provider and database diagnostics must not become client messages.
    }
    return { success: false, error: 'Failed to send verification email' };
};

/**
 * Complete flow: generate, store, and send verification code
 * @param email - Recipient email
 * @param config - Verification code configuration
 * @returns Result with success status and the generated code
 */
export const generateAndSendVerificationCode = async (
    env: StorageEnv & MailEnv,
    email: string,
    config: VerificationCodeConfig
): Promise<SendVerificationCodeResult & { code?: string }> => {
    const code = generateVerificationCode();
    const key = `${config.keyPrefix}${email}`;

    // Check if code already exists
    const exists = await checkVerificationCodeExists(env, key);
    if (exists) {
        return {
            success: false,
            error: 'A verification code has already been sent. Please wait before requesting another one.'
        };
    }

    // Store the code
    await storeVerificationCode(env, key, code, config.ttlSeconds);

    // Send the email
    const template = config.emailTemplate(code);
    const sendResult = await sendVerificationEmail(env, email, config.emailSubject, template);

    if (!sendResult.success) {
        // Clean up the stored code if email fails
        await deleteVerificationCode(env, key);
        return sendResult;
    }

    return { success: true, code };
};

/**
 * Verify a submitted code against the stored code
 * @param email - User email
 * @param submittedCode - Code submitted by user
 * @param keyPrefix - KV key prefix
 * @returns Whether the code is valid
 */
export const verifySubmittedCode = async (
    env: StorageEnv,
    email: string,
    submittedCode: string,
    keyPrefix: string
): Promise<boolean> => {
    const key = `${keyPrefix}${email}`;
    const storedCode = await getVerificationCode(env, key);

    if (!storedCode) {
        return false;
    }

    return constantTimeEquals(storedCode, submittedCode);
};

/**
 * Verify a submitted token against a stored hash
 * @param email - User email
 * @param submittedToken - Token submitted by user
 * @param keyPrefix - KV key prefix
 * @returns Whether the token is valid
 */
export const verifySubmittedToken = async (
    env: StorageEnv,
    email: string,
    submittedToken: string,
    keyPrefix: string
): Promise<boolean> => {
    const key = `${keyPrefix}${email}`;
    const storedHash = await getVerificationCode(env, key);

    if (!storedHash) {
        return false;
    }

    const submittedHash = await sha256Hash(submittedToken);
    return constantTimeEquals(storedHash, submittedHash);
};
