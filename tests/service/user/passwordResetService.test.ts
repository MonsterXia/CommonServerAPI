import { createTestDatabase } from '../../helpers/d1';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendPasswordResetCode, resetPassword } from '@/service/user/passwordResetService';
import { buildContextJson } from '@/util/hono';
import bcrypt from 'bcryptjs';

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock('@/common/service/verificationService', async importOriginal => ({
    ...await importOriginal<object>(), generateVerificationCode: () => '123456', sendVerificationEmail: sendMail,
}));
let database: ReturnType<typeof createTestDatabase>;
const app = new Hono();
app.post('/code', async c => buildContextJson(c, await sendPasswordResetCode(c, await c.req.json())));
app.post('/reset', async c => buildContextJson(c, await resetPassword(c, await c.req.json())));
const identity = { username: 'alice', email: 'alice@example.com' };
const reset = { ...identity, code: '123456', password: 'NewPassword1!' };
const call = (path: string, data: unknown) => app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }, { DB: database.db, JWT_SECRET: 'reset-test-secret' });

beforeEach(() => {
    database = createTestDatabase();
    database.sqlite.prepare('INSERT INTO User(id,username,email,password,updatedAt) VALUES (1,?,?,?,CURRENT_TIMESTAMP)')
        .run(identity.username, identity.email, 'old-hash');
    sendMail.mockReset().mockResolvedValue({ success: true });
});
afterEach(() => database.sqlite.close());
describe('password reset with real SQLite transaction semantics', () => {
    it('stores only a hash, enforces cooldown, resets once and revokes sessions', async () => {
        expect((await call('/code', identity)).status).toBe(200);
        expect((await call('/code', identity)).status).toBe(200);
        expect(sendMail).toHaveBeenCalledTimes(1);
        expect(database.sqlite.prepare('SELECT codeHash FROM PasswordResetChallenge').get()?.codeHash).not.toBe('123456');
        const response = await call('/reset', reset);
        expect(response.status).toBe(200);
        expect(response.headers.get('set-cookie')).toContain('auth_token=');
        const user = database.sqlite.prepare('SELECT password,sessionVersion FROM User').get()!;
        expect(user.sessionVersion).toBe(1);
        expect(await bcrypt.compare(reset.password, user.password as string)).toBe(true);
        expect((await call('/reset', reset)).status).toBe(400);
    });
    it('does not charge a replacement challenge for an older failed verification', async () => {
        await call('/code', identity);
        const prepare = database.db.prepare.bind(database.db);
        let replaced = false;
        database.db.prepare = sql => {
            if (sql.startsWith('UPDATE PasswordResetChallenge SET attempts')) {
                // The new challenge may even have drawn the same digits.
                database.sqlite.exec('UPDATE PasswordResetChallenge SET sentAt=sentAt+1, attempts=0');
                replaced = true;
            }
            return prepare(sql);
        };
        expect((await call('/reset', { ...reset, code: '654321' })).status).toBe(400);
        expect(replaced).toBe(true);
        expect(database.sqlite.prepare('SELECT attempts FROM PasswordResetChallenge').get()?.attempts).toBe(0);
    });

    it('keeps a replacement with the same hash when an earlier correct submission finishes late', async () => {
        await call('/code', identity);
        const batch = database.db.batch.bind(database.db);
        database.db.batch = statements => {
            database.sqlite.exec('UPDATE PasswordResetChallenge SET sentAt=sentAt+1');
            return batch(statements);
        };
        expect((await call('/reset', reset)).status).toBe(400);
        expect(database.sqlite.prepare('SELECT sessionVersion FROM User').get()?.sessionVersion).toBe(0);
        expect(database.sqlite.prepare('SELECT COUNT(*) AS n FROM PasswordResetChallenge').get()?.n).toBe(1);
    });

    it('admits one concurrent reset and invalidates old sessions once', async () => {
        await call('/code', identity);
        const responses = await Promise.all([call('/reset', reset), call('/reset', reset)]);
        expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
        expect(database.sqlite.prepare('SELECT sessionVersion FROM User').get()?.sessionVersion).toBe(1);
    });

    it('rejects expired codes and weak passwords', async () => {
        await call('/code', identity);
        expect((await call('/reset', { ...reset, password: 'weak' })).status).toBe(400);
        database.sqlite.exec('UPDATE PasswordResetChallenge SET expiresAt=0');
        expect((await call('/reset', reset)).status).toBe(400);
        expect(database.sqlite.prepare('SELECT password FROM User').get()?.password).toBe('old-hash');
    });
    it('locks a challenge after five incorrect attempts', async () => {
        await call('/code', identity);
        for (let n=0; n<5; n++) expect((await call('/reset', { ...reset, code: '654321' })).status).toBe(400);
        expect((await call('/reset', reset)).status).toBe(400);
        await call('/code', identity);
        expect(sendMail).toHaveBeenCalledTimes(1);
    });
    it('does not send mail for a mismatched account and cleans up failed delivery', async () => {
        expect((await call('/code', { ...identity, email: 'other@example.com' })).status).toBe(200);
        expect(sendMail).not.toHaveBeenCalled();
        sendMail.mockResolvedValue({ success: false });
        expect((await call('/code', identity)).status).toBe(503);
        expect(database.sqlite.prepare('SELECT COUNT(*) AS count FROM PasswordResetChallenge').get()?.count).toBe(0);
    });
});
