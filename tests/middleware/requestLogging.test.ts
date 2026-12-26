import { afterEach, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({ WorkflowEntrypoint: class {} }));
afterEach(() => { vi.restoreAllMocks(); });

it('logs request metadata without query credentials', async () => {
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { default: app } = await import('@/index');
    const response = await app.request('https://api.example.com/?token=private-token&cred=private-cred', {}, { APP_ENV: 'production' });
    expect(response.status).toBe(200);
    const output = JSON.stringify(logs.mock.calls);
    expect(output).not.toContain('private-token');
    expect(output).not.toContain('private-cred');
    expect(output).toContain('GET');
    expect(output).toContain('200');
});

it('keeps check-in failures private even when CSRF rejects the request before authentication', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { default: app } = await import('@/index');
    const response = await app.request('/game/hypergryph/account/check-in', {
        method: 'POST', headers: { origin: 'https://example.org' },
    }, { APP_ENV: 'production' });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ httpStatus: 403 });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
});
