import type { Context } from 'hono';
import bcrypt from 'bcryptjs';
import { bcryptSaltRounds } from '@/common/config/bcryptConfig';
import VerificationTemplate from '@/common/Email/template/verificationTemplate';
import { generateVerificationCode, sha256Hash, sendVerificationEmail } from '@/common/service/verificationService';
import { getJWTSecret } from '@/lib/jwtCore';
import { generateToken, setAuthCookie } from '@/lib/jwt';
import { reserveChallenge } from '@/common/service/challengeStore';
import type { UserRegisterRequestPayload } from '@/model/user/user';
import { buildStandardServerResponse as result } from '@/util/hono';

const hashCode = (c: Context, email: string, code: string) =>
    sha256Hash(`${getJWTSecret(c)}:registration:${email}:${code}`);

export async function sendRegistrationCode(c: Context, email: string) {
    const db = c.env.DB as D1Database;
    const code = generateVerificationCode();
    const hash = await hashCode(c, email, code);
    const now = Date.now();
    const stored = await reserveChallenge(db, 'RegistrationChallenge', db.prepare(`INSERT INTO RegistrationChallenge(email,codeHash,expiresAt)
        SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM User WHERE email=?)
        ON CONFLICT(email) DO UPDATE SET codeHash=excluded.codeHash,expiresAt=excluded.expiresAt
        WHERE RegistrationChallenge.expiresAt<=?`).bind(email, hash, now + 300000, email, now), now);
    if (!stored) {
        if (await db.prepare('SELECT id FROM User WHERE email=?').bind(email).first()) {
            return result(false, 'Email already exists', null, null, 409);
        }
        return result(false, 'Verification code already sent', null, null, 429);
    }
    const mail = await sendVerificationEmail(c.env, email, 'Verification Code', VerificationTemplate({ code }));
    if (!mail.success) {
        await db.prepare('DELETE FROM RegistrationChallenge WHERE email=? AND codeHash=? AND expiresAt=?').bind(email, hash, now + 300000).run();
        return result(false, 'Failed to send verification code', null, null, 500);
    }
    return result(true, 'Verification code sent successfully', null, null, 200);
}

export async function registerUser(c: Context, user: UserRegisterRequestPayload) {
    try {
        const db = c.env.DB as D1Database;
        const conflict = () => db.prepare('SELECT id FROM User WHERE username=? OR email=?')
            .bind(user.username, user.email).first();
        if (await conflict()) return result(false, 'Username or email already exists', null, null, 409);
        const hash = await hashCode(c, user.email, user.registrationCode);
        const valid = await db.prepare('SELECT email FROM RegistrationChallenge WHERE email=? AND codeHash=? AND expiresAt>?')
            .bind(user.email, hash, Date.now()).first();
        if (!valid) return result(false, 'Invalid or expired verification code', null, null, 400);
        const password = await bcrypt.hash(user.password, bcryptSaltRounds);
        // A signing failure must leave the challenge usable. Never send a cookie
        // until the insert has committed successfully.
        const token = await generateToken(c, { username: user.username, sessionVersion: 0 });
        const now = Date.now();
        const createdAt = new Date(now).toISOString();
        // The insert and one-time consumption commit together. A conflict inserts nothing
        // and leaves the challenge available for a different username.
        const inserted = await db.batch<{
            id: number; username: string; email: string; phone: string | null;
            isAdmin: number; sessionVersion: number; createdAt: string; updatedAt: string;
        }>([
            db.prepare(`INSERT INTO User(username,email,password,sessionVersion,createdAt,updatedAt)
                SELECT ?,?,?,0,?,? WHERE EXISTS (
                    SELECT 1 FROM RegistrationChallenge WHERE email=? AND codeHash=? AND expiresAt>?
                ) ON CONFLICT DO NOTHING
                RETURNING id,username,email,phone,isAdmin,sessionVersion,createdAt,updatedAt`)
                .bind(user.username, user.email, password, createdAt, createdAt, user.email, hash, now),
            db.prepare('DELETE FROM RegistrationChallenge WHERE email=? AND codeHash=? AND changes()=1')
                .bind(user.email, hash),
        ]);
        const newUser = inserted[0].results[0];
        if (!newUser) {
            return await conflict()
                ? result(false, 'Username or email already exists', null, null, 409)
                : result(false, 'Invalid or expired verification code', null, null, 400);
        }
        const publicUser = {
            ...newUser, isAdmin: Boolean(newUser.isAdmin),
            createdAt: new Date(newUser.createdAt), updatedAt: new Date(newUser.updatedAt),
        };
        let message = 'User registered successfully';
        try {
            setAuthCookie(c, token);
        } catch {
            // Registration is committed and the signed token remains usable.
            message = 'User registered successfully. Please sign in to start a browser session.';
        }
        return result(true, message, { user: publicUser, token }, null, 201);
    } catch {
        return result(false, 'User registration failed', null, null, 500);
    }
}
