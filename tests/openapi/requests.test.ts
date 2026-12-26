import { beforeEach, describe, expect, it, vi } from 'vitest';
import router from '@/router/router';
import { normalizeGameOverview } from '@/service/game/hypergryph/skIsland/overview';
import { getCurrentUser } from '@/lib/jwt';
import { getCurrentPostAdmin } from '@/lib/postAdminJwt';
import { userRegisterService } from '@/service/user/userService';
import { bindCurrentUserService } from '@/service/post/postAdminService';
import {
    bindHypergryphAccount,
    getBoundGames,
    getBoundGameOverview,
} from '@/service/game/hypergryph/accountService';
import { envelope, checkInResult, registrationResult, gameOverview } from '@/openapi/schemas';

vi.mock('@/lib/prisma', () => ({
    getPrismaClient: vi.fn(() => {
        throw new Error('Unexpected database access');
    }),
}));
vi.mock('@/lib/jwt', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getCurrentUser: vi.fn(),
}));
vi.mock('@/lib/postAdminJwt', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getCurrentPostAdmin: vi.fn(),
}));
vi.mock('@/service/user/userService', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    userRegisterService: vi.fn(),
}));
vi.mock('@/service/post/postAdminService', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    bindCurrentUserService: vi.fn(),
}));
vi.mock('@/service/game/hypergryph/accountService', () => ({
    bindHypergryphAccount: vi.fn(),
    unbindHypergryphAccount: vi.fn(),
    getBoundGames: vi.fn(),
    getBoundGameOverview: vi.fn(),
}));

const post = (path: string, input: unknown) =>
    router.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
    });
beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    vi.mocked(getCurrentPostAdmin).mockResolvedValue(null);
});

describe('OpenAPI request boundary', () => {
    it('rejects an oversized streamed body with a small 413 response', async () => {
        const bytes = new TextEncoder().encode(JSON.stringify({ username: 'test', password: 'x'.repeat(70000) }));
        const response = await router.request('/user/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }),
            duplex: 'half',
        } as RequestInit);
        expect(response.status).toBe(413);
        expect((await response.text()).length).toBeLessThan(1024);
    });

    it('rejects an excessive role array before expanding item validation errors', async () => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        const response = await post('/game/hypergryph/account/check-in', { roles: Array.from({ length: 10000 }, () => ({})) });
        expect(response.status).toBe(400);
        expect((await response.text()).length).toBeLessThan(1024);
        expect(getBoundGames).not.toHaveBeenCalled();
    });

    it('caps errors for a permitted-size but invalid role array', async () => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        const response = await post('/game/hypergryph/account/check-in', { roles: Array.from({ length: 100 }, () => ({})) });
        expect(response.status).toBe(400);
        expect((await response.text()).length).toBeLessThan(2048);
    });

    it('accepts 100 valid role selectors and preserves authentication before validation', async () => {
        const roles = Array.from({ length: 100 }, (_, n) => ({ appCode: 'arknights', uid: `${n}`, gameId: '1' }));
        expect((await post('/game/hypergryph/account/check-in', { roles })).status).toBe(401);
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        vi.mocked(getBoundGames).mockResolvedValue({ success: true, message: 'OK', data: null, httpStatus: 200 });
        expect((await post('/game/hypergryph/account/check-in', { roles })).status).toBe(200);
        expect(getBoundGames).toHaveBeenCalledWith(expect.anything(), true, roles);
    });
    it.each([null, [], {}, { username: 1, password: 'secret' }, { username: 'test' }])(
        'rejects invalid login body %j before the service',
        async (input) => {
            const response = await post('/user/login', input);
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({
                message: 'Invalid request',
                httpStatus: 400,
            });
        },
    );

    it('rejects an unsupported media type with the JSON error envelope', async () => {
        const response = await router.request('/user/login', {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: '{"username":"test","password":"secret"}',
        });
        expect(response.status).toBe(415);
        expect(await response.json()).toMatchObject({ httpStatus: 415, error: null });
    });

    it.each(['/game/hypergryph/token/validate', '/game/hypergryph/skLand/cred/validate'])(
        'requires credential query parameters at %s',
        async (path) => {
            const response = await router.request(path);
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({ httpStatus: 400 });
        },
    );

    it('keeps service normalization and registration response compatible', async () => {
        const data = {
            user: {
                id: 1,
                username: 'test-user',
                email: 'user@example.com',
                phone: null,
                isAdmin: false,
                sessionVersion: 0,
                createdAt: new Date('2026-01-01T00:00:00Z'),
                updatedAt: new Date('2026-01-01T00:00:00Z'),
            },
            token: 'fixture-token',
        };
        vi.mocked(userRegisterService).mockResolvedValue({
            success: true,
            message: 'Registered',
            data,
            httpStatus: 201,
        });
        const response = await post('/user/register', {
            username: 'test-user',
            email: ' User@Example.com ',
            password: 'Strong!Password',
            registrationCode: '123456',
        });
        expect(response.status).toBe(201);
        expect(userRegisterService).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ email: 'user@example.com' }),
        );
        expect(envelope(registrationResult, 201).safeParse(await response.json()).success).toBe(
            true,
        );
    });

    it('applies the shared UTF-8 password limit without echoing the password', async () => {
        const password = `Aa!${'界'.repeat(24)}`;
        const response = await post('/user/register', {
            username: 'test-user',
            email: 'user@example.com',
            password,
            registrationCode: '123456',
        });
        expect(response.status).toBe(400);
        expect(await response.text()).not.toContain(password);
        expect(userRegisterService).not.toHaveBeenCalled();
    });

    it.each([
        { phone: '13800000000', method: 'sms', code: 'bad' },
        { phone: '13800000000', method: 'sms', password: 'irrelevant' },
        { phone: '13800000000', method: 'password', password: '' },
        { phone: 'invalid', method: 'password', password: 'secret' },
    ])('validates the authenticated binding variant %j', async (input) => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        const response = await post('/game/hypergryph/account', input);
        expect(response.status).toBe(400);
        expect(bindHypergryphAccount).not.toHaveBeenCalled();
    });

    it('returns 400 rather than 503 for malformed JSON after game-account authentication', async () => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        const response = await router.request('/game/hypergryph/account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{',
        });
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ message: 'Invalid JSON', httpStatus: 400 });
    });

    it('requires both identities before binding accounts', async () => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        expect((await post('/post/admin/binding', {})).status).toBe(401);
        expect(bindCurrentUserService).not.toHaveBeenCalled();
        vi.mocked(getCurrentUser).mockResolvedValue(null);
        vi.mocked(getCurrentPostAdmin).mockResolvedValue({
            postAdminId: 1,
            email: 'admin@example.com',
            kind: 'post-admin',
        });
        expect((await post('/post/admin/binding', {})).status).toBe(401);
        expect(bindCurrentUserService).not.toHaveBeenCalled();
    });

    it('validates overview identifiers before reading linked roles', async () => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        const response = await router.request(
            '/game/hypergryph/account/overview?appCode=arknights&uid=test',
        );
        expect(response.status).toBe(400);
        expect(getBoundGameOverview).not.toHaveBeenCalled();
    });

    it.each(['arknights', 'endfield'])(
        'matches the %s overview schema with missing upstream fields',
        (appCode) => {
            const account = { appCode, uid: 'fixture', gameId: '1', nickName: 'Doctor' };
            const raw =
                appCode === 'arknights'
                    ? { status: { level: 1 } }
                    : { detail: { base: { level: 1 } } };
            const data = normalizeGameOverview(account, raw);
            expect(gameOverview.safeParse(JSON.parse(JSON.stringify(data))).success).toBe(true);
            expect(data.operators).toBeNull();
        },
    );

    it('preserves 207 and per-account failures after OpenAPI migration', async () => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        vi.mocked(getBoundGames).mockResolvedValue({
            success: true,
            message: 'Partial result',
            httpStatus: 207,
            data: {
                requestId: '0c9c7c31-f07a-4049-a814-e96b3048b44f', completedAt: 1, durationMs: 10, results: [], summary: {total:1,success:0,alreadyCheckedIn:0,failed:1},
                checkInResults: [],
                errorResults: [
                    {
                        appCode: 'arknights',
                        uid: 'test',
                        gameId: '1',
                        nickName: 'Doctor',
                        error: 'Upstream unavailable',
                    },
                ],
            },
        });
        const response = await router.request('/game/hypergryph/account/check-in', {
            method: 'POST',
        });
        expect(response.status).toBe(207);
        expect(envelope(checkInResult, 207).safeParse(await response.json()).success).toBe(true);
        expect(getBoundGames).toHaveBeenCalledWith(expect.anything(), true, undefined);
    });
    it.each([undefined, '', '{}'])('checks all roles for an absent or empty JSON body %j', async body => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        vi.mocked(getBoundGames).mockResolvedValue({ success: true, message: 'OK', data: null, httpStatus: 200 });
        const response = await router.request('/game/hypergryph/account/check-in', {
            method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body,
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ httpStatus: 200 });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(getBoundGames).toHaveBeenCalledWith(expect.anything(), true, undefined);
    });

    it('keeps oversized check-in responses private before auth', async () => {
        const response = await post('/game/hypergryph/account/check-in', { roles: ['x'.repeat(65536)] });
        expect(response.status).toBe(413);
        expect(await response.json()).toMatchObject({ httpStatus: 413 });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(getBoundGames).not.toHaveBeenCalled();
    });

    it.each(['overview', 'check-in'])('keeps %s upstream errors private', async operation => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        const response = { success: false, message: 'Unavailable', httpStatus: 502, data: null } as const;
        vi.mocked(getBoundGameOverview).mockResolvedValue(response);
        vi.mocked(getBoundGames).mockResolvedValue(response);
        const result = operation === 'overview'
            ? await router.request('/game/hypergryph/account/overview?appCode=arknights&uid=1&gameId=2')
            : await post('/game/hypergryph/account/check-in', {});
        expect(result.status).toBe(502);
        expect(await result.json()).toMatchObject({ httpStatus: 502 });
        expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it.each(['overview', 'check-in'])('protects %s error responses before auth and validation', async operation => {
        const url = '/game/hypergryph/account/' + operation;
        const call = () => operation === 'overview' ? router.request(url) : post(url, { roles: [] });
        const unauthorized = await call();
        expect(unauthorized.status).toBe(401);
        expect(unauthorized.headers.get('Cache-Control')).toBe('private, no-store');
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        const invalid = await call();
        expect(invalid.status).toBe(400);
        expect(invalid.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it.each([
        ['application/json', '{'],
        ['application/json', '   '],
        ['application/json', '{"role":[]}'],
        ['application/json', '{"unexpected":true}'],
        ['application/json', 'null'],
        ['application/json', '{"roles":[]}'],
        ['application/json', '{"roles":[{"appCode":"endfield","uid":"x"}]}'],
        ['text/plain', '{"roles":[]}'],
    ])('rejects invalid check-in selection without signing all roles: %s %s', async (contentType, body) => {
        vi.mocked(getCurrentUser).mockResolvedValue({ username: 'test-user' });
        vi.mocked(getBoundGames).mockClear();
        const response = await router.request('/game/hypergryph/account/check-in', {method:'POST',headers:{'Content-Type':contentType},body});
        expect(response.status).toBe(contentType === 'text/plain' ? 415 : 400);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(await response.json()).toMatchObject({ httpStatus: response.status });
        expect(getBoundGames).not.toHaveBeenCalled();
    });

});
