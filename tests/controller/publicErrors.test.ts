import { expect, it, vi } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import router from '@/router/router';
import { createNewRouter } from '@/router/routerfactory';

const internal = 'internal diagnostic for test only';
vi.mock('@/lib/prisma', () => ({ getPrismaClient: () => { throw new Error(internal); } }));
vi.mock('@/common/API/skLand', () => ({
    skLandGetCredAPI: async () => { throw new Error(internal); },
    skLandGameAccountsAPI: async () => ({ code: 1, message: internal }),
    skLandCredValidateAPI: async () => { throw new Error(internal); },
}));

it('does not return an internal diagnostic attached to an HTTP rejection', async () => {
    const app = createNewRouter();
    app.use('*', () => { throw new HTTPException(403, { message: internal }); });
    const response = await app.request('/');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ httpStatus: 403, message: 'Forbidden', error: null });
});

it.each([
    ['/user/username/sample/exist', undefined],
    ['/user/login', { username: 'sample', password: crypto.randomUUID() }],
    ['/post/admin/login', { email: 'admin@example.com', password: crypto.randomUUID() }],
    ['/game/hypergryph/skLand/cred', { code: crypto.randomUUID() }],
    ['/game/hypergryph/skLand/cred/validate?cred=' + crypto.randomUUID(), undefined],
    ['/game/hypergryph/skLand/accounts', { cred: crypto.randomUUID(), token: crypto.randomUUID() }],
] as const)('hides database and upstream diagnostics at %s', async (path, input) => {
    const response = await router.request(path, input ? {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    } : {});
    expect(response.status).toBe(500);
    const json = await response.json();
    expect(json).toMatchObject({ httpStatus: 500 });
    expect(json).not.toHaveProperty('data');
    expect(JSON.stringify(json)).not.toContain(internal);
});
