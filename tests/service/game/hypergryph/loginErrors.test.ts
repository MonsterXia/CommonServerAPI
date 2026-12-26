import { AxiosError } from 'axios';
import { expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import router from '@/router/router';

const { upstream } = vi.hoisted(() => ({ upstream: vi.fn() }));
vi.mock('@/common/API/skLand', () => ({ skLandGetCredAPI: upstream }));
vi.mock('@/common/API/hypergryph', () => ({
    hypergryphSendPhoneCodeAPI: upstream,
    hypergryphTokenByPhoneCodeAPI: upstream,
    hypergryphTokenByPasswordAPI: upstream,
    hypergryphTokenValidateAPI: upstream,
    hypergryphGrantOAuthTokenAPI: upstream,
}));
const app = new Hono().route('/', router);
it.each([
    ['/sms', { phone: '13800000000' }],
    ['/token/sms', { phone: '13800000000', code: '123456' }],
    ['/token/password', { phone: '13800000000', password: 'private-password' }],
    ['/token/oauth', { token: 'private-token' }],
    ['/token/validate?token=private-token', null],
] as const)('does not serialize transport credentials at %s', async (path, body) => {
    upstream.mockRejectedValue(new AxiosError('private transport details', 'ERR_NETWORK', {
        headers: { Authorization: 'private-auth' }, data: JSON.stringify({ password: 'private-password' }),
        params: { token: 'private-token' },
    } as never));
    const response = await app.request(`/game/hypergryph${path}`, body ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {});
    expect(response.status).toBe(500);
    const json = await response.json<{ error: unknown }>();
    expect(JSON.stringify(json)).not.toContain('private-');
    expect(json.error).toBe('Upstream request failed');
});

it.each([
    ['/token/password', { phone: 'example', password: crypto.randomUUID() }, {}],
    ['/token/sms', { phone: 'example', code: crypto.randomUUID() }, { token: '   ' }],
    ['/token/oauth', { token: crypto.randomUUID() }, { code: null }],
    ['/skLand/cred', { code: crypto.randomUUID() }, { cred: '   ' }],
] as const)('rejects incomplete success payloads at %s', async (path, input, data) => {
    upstream.mockResolvedValue({ status: 0, code: 0, data });
    const response = await app.request('/game/hypergryph' + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    expect(response.status).toBe(500);
    const json = await response.json();
    expect(json).toMatchObject({ httpStatus: 500, error: 'Upstream request failed' });
    expect(json).not.toHaveProperty('data');
});

it('projects only documented fields on a successful credential exchange', async () => {
    const credential = { userId: 'test', token: crypto.randomUUID(), cred: crypto.randomUUID() };
    upstream.mockResolvedValue({ code: 0, data: { ...credential, extra: 'discard' } });
    const response = await app.request('/game/hypergryph/skLand/cred', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: crypto.randomUUID() }),
    });
    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual(credential);
});

it('returns the documented 502 envelope when the legacy check-in login fails', async () => {
    upstream.mockResolvedValue({ status: 1, msg: 'internal details' });
    const response = await app.request('/game/hypergryph/skLand/checkIn', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: 'example', password: crypto.randomUUID() }),
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ httpStatus: 502, message: 'Hypergryph login failed', error: 'Unknown error' });
});
