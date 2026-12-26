import bcrypt from 'bcryptjs';
import type { Context } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    checkPostAdminEmailAvailabilityService,
    initializePostAdminRegistrationService,
    validatePostAdminRegistrationService,
} from '@/service/post/postAdminService';
import { sha256Hash } from '@/common/service/verificationService';
import { createTestDatabase } from '../../helpers/d1';
import { publicPostAdmin } from '@/openapi/schemas';

const { sendMail, generateToken } = vi.hoisted(() => ({ sendMail: vi.fn(), generateToken: vi.fn() }));
vi.mock('@/common/service/verificationService', async original => ({
    ...await original<object>(),
    generateVerificationToken: generateToken,
    sendVerificationEmail: sendMail,
}));

let database: ReturnType<typeof createTestDatabase>;
let c: Context;
const email = 'admin@example.com';
const password = () => crypto.randomUUID() + 'Aa!';
const init = (value = password()) => initializePostAdminRegistrationService(c, { email, password: value });
const validate = (token: string) => validatePostAdminRegistrationService(c, { email, token });
const pending = () => database.sqlite.prepare('SELECT * FROM PostAdminRegistration WHERE email=?').get(email);
const admin = () => database.sqlite.prepare('SELECT * FROM PostAdmin WHERE email=?').get(email);

beforeEach(() => {
    database = createTestDatabase();
    c = { env: { APP_ENV: 'development', DB: database.db } } as Context;
    generateToken.mockReset().mockImplementation(() => crypto.randomUUID());
    sendMail.mockReset().mockResolvedValue({ success: true });
});
afterEach(() => database.sqlite.close());

describe('Post administrator registration in D1', () => {
    it('pairs both hashes, protects the first link and consumes it exactly once', async () => {
        const original = password();
        expect((await init(original)).httpStatus).toBe(200);
        const token = generateToken.mock.results[0].value;
        const first = pending()!;
        expect(first.tokenHash).toBe(await sha256Hash(token));
        expect(await bcrypt.compare(original, String(first.passwordHash))).toBe(true);
        expect(await checkPostAdminEmailAvailabilityService(c, email)).toMatchObject({ data: false });
        expect((await init()).httpStatus).toBe(409);
        expect(sendMail).toHaveBeenCalledTimes(1);
        expect((await validate(crypto.randomUUID())).httpStatus).toBe(400);
        expect(pending()).toEqual(first);
        const result = await validate(token);
        expect(result.httpStatus).toBe(201);
        expect(publicPostAdmin.parse(JSON.parse(JSON.stringify(result.data)))).toMatchObject({ email });
        expect(result.data).not.toHaveProperty('password');
        expect(admin()?.password).toBe(first.passwordHash);
        expect(pending()).toBeUndefined();
        expect((await validate(token)).httpStatus).toBe(410);
        expect((await init()).httpStatus).toBe(409);
    });

    it('only sends one link when two requests race and accepts one concurrent validation', async () => {
        const results = await Promise.all([init(), init()]);
        expect(results.map(r => r.httpStatus).sort()).toEqual([200, 409]);
        expect(sendMail).toHaveBeenCalledTimes(1);
        const token = generateToken.mock.results[results.findIndex(r => r.httpStatus === 200)].value;
        const responses = await Promise.all([validate(token), validate(token)]);
        expect(responses.map(r => r.httpStatus).sort()).toEqual([201, 409]);
        expect(pending()).toBeUndefined();
        expect(admin()).toBeDefined();
    });

    it('never reads legacy KV records and requires an active D1 challenge', async () => {
        const get = vi.fn();
        c.env.KV = { get };
        expect((await validate(crypto.randomUUID())).httpStatus).toBe(410);
        await init();
        database.sqlite.exec('UPDATE PostAdminRegistration SET expiresAt=0');
        expect((await validate(generateToken.mock.results[0].value)).httpStatus).toBe(410);
        expect((await checkPostAdminEmailAvailabilityService(c, email)).data).toBe(true);
        expect(get).not.toHaveBeenCalled();
        expect(admin()).toBeUndefined();
    });

    it('cleans up its own failed delivery without removing a later replacement', async () => {
        sendMail.mockResolvedValueOnce({ success: false });
        expect((await init()).httpStatus).toBe(500);
        expect(pending()).toBeUndefined();

        const started = Promise.withResolvers<void>();
        const finish = Promise.withResolvers<{ success: boolean }>();
        sendMail.mockImplementationOnce(() => { started.resolve(); return finish.promise; });
        const late = init();
        await started.promise;
        database.sqlite.exec('UPDATE PostAdminRegistration SET expiresAt=0');
        expect((await init()).httpStatus).toBe(200);
        const next = pending();
        finish.resolve({ success: false });
        expect((await late).httpStatus).toBe(500);
        expect(pending()).toEqual(next);
        expect((await validate(generateToken.mock.results.at(-1)!.value)).httpStatus).toBe(201);
    });

    it('rechecks expiry at write time and rolls back if consumption fails', async () => {
        await init();
        const token = generateToken.mock.results[0].value;
        database.sqlite.exec(`CREATE TRIGGER prevent_consume BEFORE DELETE ON PostAdminRegistration
            BEGIN SELECT RAISE(ABORT, 'simulated cleanup failure'); END;`);
        await expect(validate(token)).rejects.toThrow('simulated cleanup failure');
        expect(admin()).toBeUndefined();
        expect(pending()).toBeDefined();
        database.sqlite.exec('DROP TRIGGER prevent_consume');
        const batch = database.db.batch.bind(database.db);
        database.db.batch = statements => {
            database.sqlite.exec('UPDATE PostAdminRegistration SET expiresAt=0');
            return batch(statements);
        };
        expect((await validate(token)).httpStatus).toBe(410);
        expect(admin()).toBeUndefined();
    });

    it('an in-flight validation cannot create an account from a replacement challenge', async () => {
        await init();
        const previous = generateToken.mock.results[0].value;
        const replacement = crypto.randomUUID();
        const tokenHash = await sha256Hash(replacement);
        const passwordHash = await bcrypt.hash(password(), 4);
        const batch = database.db.batch.bind(database.db);
        database.db.batch = statements => {
            database.db.batch = batch;
            database.sqlite.prepare('UPDATE PostAdminRegistration SET tokenHash=?,passwordHash=? WHERE email=?')
                .run(tokenHash, passwordHash, email);
            return batch(statements);
        };
        expect((await validate(previous)).httpStatus).toBe(410);
        expect(admin()).toBeUndefined();
        expect(pending()?.tokenHash).toBe(tokenHash);
        expect((await validate(replacement)).httpStatus).toBe(201);
        expect(admin()?.password).toBe(passwordHash);
    });

    it('returns a conflict if an existing account wins the unique constraint', async () => {
        await init();
        database.sqlite.prepare('INSERT INTO PostAdmin(email,password,updatedAt) VALUES (?,?,CURRENT_TIMESTAMP)')
            .run(email, crypto.randomUUID());
        expect((await validate(generateToken.mock.results[0].value)).httpStatus).toBe(409);
        expect(pending()).toBeDefined();
    });
});
