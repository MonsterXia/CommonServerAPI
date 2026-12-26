import type { Context } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import { getBoundGames, getBoundGameOverview } from '@/service/game/hypergryph/accountService';

vi.mock('@/lib/prisma', () => ({ getPrismaClient: () => ({
    user: { findUnique: async () => ({ id: 1 }) },
    hypergryphAccount: { findUnique: async () => ({ token: crypto.randomUUID() }) },
}) }));
vi.mock('@/util/skLand', () => ({ getSkLandSignHeader: async () => ({}) }));

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const steps = ['grant', 'generate_cred_by_code', 'binding'];
it.each(steps)('stops both account operations when %s stalls, before any profile or attendance call', async step => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', async (request: Request) => {
        const name = new URL(request.url).pathname.split('/').pop()!;
        calls.push(name);
        if (name === step) {
            signals.push(request.signal);
            return new Promise<Response>((_, reject) => {
                request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
            });
        }
        if (name === 'grant') return Response.json({ status: 0, data: { code: crypto.randomUUID() } });
        return Response.json({ code: 0, data: { userId: '1', cred: crypto.randomUUID(), token: crypto.randomUUID() } });
    });
    const c = { get: () => ({ username: 'user' }) } as unknown as Context;
    const results = Promise.all([
        getBoundGames(c, true),
        getBoundGameOverview(c, { appCode: 'arknights', uid: '1', gameId: '2' }),
    ]);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(signals).toHaveLength(2);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    for (const result of await results) expect(result).toMatchObject({ success: false, httpStatus: 502, data: null });
    expect(calls.sort()).toEqual(steps.slice(0, steps.indexOf(step) + 1).flatMap(name => [name, name]).sort());
});
