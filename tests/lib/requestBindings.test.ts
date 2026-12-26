import { afterEach, expect, it, vi } from 'vitest';
import app from '@/index';
import { getPrismaClient } from '@/lib/prisma';
import { getOBSManager } from '@/lib/OBSManager';
import { generateVerificationCode, sha256Hash } from '@/common/service/verificationService';
import { createTestDatabase } from '../helpers/d1';

vi.mock('cloudflare:workers', () => ({ WorkflowEntrypoint: class {} }));
const { deliveries } = vi.hoisted(() => ({ deliveries: [] as string[] }));
vi.mock('resend', () => ({ Resend: class {
    constructor(private readonly key: string) {}
    emails = { send: async () => { deliveries.push(this.key); return { error: null }; } };
} }));

function environment() {
    const { sqlite, db } = createTestDatabase();
    sqlite.exec("INSERT INTO EmailDailyQuota(day,count) VALUES ('2000-01-01',100)");
    const kv = { get: vi.fn().mockResolvedValue(null), put: vi.fn().mockResolvedValue(undefined) };
    const bucket = { get: vi.fn().mockResolvedValue(null) };
    const env = {
        DB: db, KV: kv as unknown as KVNamespace, OBS: bucket as unknown as R2Bucket,
        JWT_SECRET: crypto.randomUUID(), RESEND_API_KEY: crypto.randomUUID(), APP_ENV: 'development',
    };
    return { env, sqlite, kv, bucket };
}

afterEach(() => { vi.restoreAllMocks(); deliveries.length = 0; });

it('isolates overlapping Worker requests and uses the current key even when only a secret rotates', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const first = environment(), second = environment();
    const verify = (env: typeof first.env, email: string) => app.request('/user/email/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, type: 'reset_password' }),
    }, env);
    try {
        first.sqlite.prepare('INSERT INTO User(username,password,updatedAt) VALUES (?,?,CURRENT_TIMESTAMP)')
            .run('alice', crypto.randomUUID());
        const clients = [getPrismaClient(first.env), getPrismaClient(second.env)];
        expect(clients[0]).not.toBe(clients[1]);
        expect(getPrismaClient(first.env)).toBe(clients[0]);
        const lookup = async (env: typeof first.env) => {
            const response = await app.request('/user/username/alice/exist', {}, env);
            expect(response.status).toBe(200);
            return (await response.json<{ data: boolean }>()).data;
        };
        expect(await Promise.all([lookup(first.env), lookup(second.env), lookup(first.env)])).toEqual([true, false, true]);
        const results = await Promise.all([verify(first.env, 'a@example.com'), verify(second.env, 'b@example.com')]);
        expect(results.map(r => r.status)).toEqual([200, 200]);
        expect(new Set(deliveries)).toEqual(new Set([first.env.RESEND_API_KEY, second.env.RESEND_API_KEY]));
        for (const { env, sqlite, kv, bucket } of [first, second]) {
            expect(kv.put).toHaveBeenCalledTimes(1);
            expect(sqlite.prepare("SELECT count FROM EmailDailyQuota WHERE day<>'2000-01-01'").get()?.count).toBe(1);
            await getOBSManager(env).getObject('r2', 'example');
            expect(bucket.get).toHaveBeenCalledTimes(1);
        }
        const rotated = { ...second.env, RESEND_API_KEY: crypto.randomUUID() };
        expect((await verify(rotated, 'c@example.com')).status).toBe(200);
        expect(deliveries.at(-1)).toBe(rotated.RESEND_API_KEY);
    } finally {
        for (const { env, sqlite } of [first, second]) {
            await getPrismaClient(env).$disconnect();
            sqlite.close();
        }
    }
});

it('returns the correct registration and current user when two bindings assign the same ID', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const databases = [environment(), environment()];
    try {
        const accounts = await Promise.all(databases.map(async ({ env, sqlite }, i) => {
            const username = 'person-' + i;
            const email = username + '@example.com';
            const registrationCode = generateVerificationCode();
            const codeHash = await sha256Hash(`${env.JWT_SECRET}:registration:${email}:${registrationCode}`);
            sqlite.prepare('INSERT INTO RegistrationChallenge VALUES(?,?,?)').run(email, codeHash, Date.now() + 300000);
            const response = await app.request('/user/register', {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ username, email, registrationCode, password: crypto.randomUUID() + 'Aa!' }),
            }, env);
            expect(response.status).toBe(201);
            const identity = { id: 1, username, email };
            expect(await response.json()).toMatchObject({ httpStatus: 201, data: { user: identity } });
            const cookie = response.headers.get('set-cookie')!.split(';')[0];
            return { env, identity, cookie };
        }));
        await Promise.all(accounts.map(async ({ env, identity, cookie }) => {
            const response = await app.request('/user/current', { headers: { cookie } }, env);
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ httpStatus: 200, data: identity });
        }));
    } finally {
        for (const { env, sqlite } of databases) {
            await getPrismaClient(env).$disconnect();
            sqlite.close();
        }
    }
});

it('distinguishes failed R2 preconditions from success and absence', async () => {
    const metadata = { key: 'example' };
    const bucket = {
        get: vi.fn().mockResolvedValueOnce(metadata).mockResolvedValueOnce(null),
        put: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(metadata),
    };
    const obs = getOBSManager({ OBS: bucket as unknown as R2Bucket });
    const options = { onlyIf: new Headers({ 'If-Match': '"example"' }) };
    expect(await obs.getObject('r2', 'example', options)).toBe(metadata);
    expect(await obs.getObject('r2', 'missing')).toBeNull();
    expect(await obs.putObject('r2', 'example', 'content', options)).toBe(false);
    expect(await obs.putObject('r2', 'example', 'content')).toBe(true);
});
