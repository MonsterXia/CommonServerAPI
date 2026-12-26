const { register, rows } = require('./accounts.cjs');
const hg = '/game/hypergryph';
const sk = hg + '/skLand';
const base = hg + '/account';

function selectors(api, games) {
    api.check(Array.isArray(games) && games.length === 2, 'Expected both game roles');
    const roles = games.map(({ appCode, uid, gameId }) => ({ appCode, uid, gameId }));
    const [ark, end] = roles;
    api.check(ark.appCode === 'arknights' && ark.uid === '101' && ark.gameId === '1'
        && end.appCode === 'endfield' && end.uid === '202' && end.gameId === '2', 'Role IDs must be normalized strings');
    api.record('observation', { normalizedRoles: roles.length });
    return roles;
}

async function attendance(api, perform, expectedGames, partial = false) {
    const { providers, check, record } = api;
    const start = providers.calls.length;
    const { data } = await perform();
    const writes = providers.calls.slice(start).filter(name => name.endsWith('-attendance')).sort();
    const expected = expectedGames.map(name => name + '-attendance').sort();
    record('observation', { attendanceRequests: writes.length });
    check(writes.join() === expected.join(), 'Wrong games or number of attendance requests');
    if (!expected.length) return;
    const { summary, results } = data;
    const failed = partial ? 1 : 0;
    check(summary?.total === expected.length && summary.failed === failed && summary.success === expected.length - failed
        && results.length === expected.length && data.errorResults.length === failed
        && data.checkInResults.length === summary.success, 'Unexpected check-in totals');
    for (const [index, game] of expectedGames.entries()) {
        const item = results[index];
        check(item.account.appCode === game, 'Check-in result order');
        if (partial && game === 'endfield') {
            check(item.status === 'failed' && item.errorCode === 'rate_limited' && item.retryable === true, 'Missing retryable failure');
        } else {
            check(item.status === 'success' && item.rewardsComplete === true, 'Expected successful attendance and complete rewards');
            if (game === 'arknights') check(item.rewards[0]?.count === 1, 'Missing Arknights reward');
        }
    }
    record('observation', { total: summary.total, success: summary.success, failed: summary.failed, retryableRateLimit: partial });
}

async function linked(api) {
    const { get, post, request, check, record, providers } = api;
    const { id, cookie } = await register(api);
    const { phone, password, calls } = providers;
    const bound = n => rows(api, 'SELECT count(*) AS n FROM HypergryphAccount WHERE userId=?', id, n, 'HypergryphAccount');
    const game = async () => (await get('/user/current', 200, { cookie })).data.hypergryphAccount;
    record('step', { id: 'link' });
    const start = calls.length;
    await get(base + '/games', 409, { cookie });
    await post(base + '/sms', {}, 401);
    check(calls.length === start, 'Unauthenticated SMS or unbound lookup called a provider');
    check((await post(base + '/sms', { phone }, 200, cookie)).data === 'OK' && providers.sms, 'No synthetic SMS');
    const result = await post(base, { phone, method: 'sms', code: providers.sms }, 200, cookie);
    check(result.data.userId === id && result.data.phone === phone && !providers.sms, 'SMS binding');
    const refreshed = await post(base, { phone, method: 'password', password }, 200, cookie);
    check(refreshed.data.userId === id && (await game())?.phone === phone, 'Password refresh and account visibility');
    check(calls.slice(start).join() === 'sms,sms-login,password-login', 'Missing login exchange');
    await bound(1);

    record('step', { id: 'roles' });
    const [ark, end] = selectors(api, (await get(base + '/games', 200, { cookie })).data);
    const other = { ...ark, uid: '999' };
    record('step', { id: 'overview' });
    const overview = (query, status = 200) => get(base + '/overview', status, { query, cookie });
    const denied = calls.length;
    await overview(other, 403);
    check(!calls.slice(denied).some(name => name.endsWith('-profile')), 'Read an unowned profile');
    const a = (await overview(ark)).data;
    check(a.account.uid === ark.uid && a.profile.level === 17 && a.profile.mainProgress === '', 'Arknights progress or level');
    const from = calls.length;
    const e = (await overview(end)).data;
    check(e.account.uid === end.uid && e.profile.level === 23 && e.gloryRoad?.tiers.length === 3
        && e.gloryRoad.tiers.every(t => t.count === 0), 'Endfield level or empty medal counts');
    check(['endfield-profile', 'war-echoes', 'monolith'].every(x => calls.slice(from).includes(x)), 'Missing Endfield details');
    record('observation', { arknightsLevel: a.profile.level, endfieldLevel: e.profile.level, emptyProgressPreserved: true, zeroTiers: 3 });

    const path = base + '/check-in';
    const send = (body, status) => () => post(path, body, status, cookie);
    record('step', { id: 'selection' });
    await attendance(api, send({ role: [ark] }, 400), []);
    await attendance(api, send({ roles: [] }, 400), []);
    await attendance(api, send({ roles: [ark, other] }, 403), []);
    await attendance(api, send({ roles: [ark, ark] }, 200), ['arknights']);
    record('step', { id: 'all-roles' });
    const both = ['arknights', 'endfield'];
    await attendance(api, send(undefined, 200), both);
    await attendance(api, () => request('POST', path, 200, { cookie, emptyJson: true }), both);
    await attendance(api, send({}, 200), both);
    record('step', { id: 'partial' });
    providers.limitEndfield = true;
    try { await attendance(api, send({ roles: [ark, end] }, 207), both, true); }
    finally { providers.limitEndfield = false; }

    record('step', { id: 'unlink' });
    check((await request('DELETE', base, 200, { cookie })).data === null, 'Unbind response');
    await bound(0);
    check(await game() === null, 'User still has a game account');
    await get(base + '/games', 409, { cookie });
}

async function legacy(api) {
    const { get, post, providers, check, record } = api;
    const { phone, password, calls } = providers;
    record('step', { id: 'provider-login' });
    check((await post(hg + '/sms', { phone })).data === 'OK' && providers.sms, 'SMS dispatch');
    const sms = (await post(hg + '/token/sms', { phone, code: providers.sms })).data;
    const token = (await post(hg + '/token/password', { phone, password })).data;
    check(typeof sms === 'string' && sms && typeof token === 'string' && token && !providers.sms, 'Both login methods must return tokens');
    const identity = (await get(hg + '/token/validate', 200, { query: { token: sms } })).data;
    check(identity.phone === phone && identity.hgId === 'demo', 'Unexpected Hypergryph identity');
    record('step', { id: 'exchange' });
    const code = (await post(hg + '/token/oauth', { token })).data;
    const credentials = (await post(sk + '/cred', { code })).data;
    check(['cred', 'token', 'userId'].every(k => typeof credentials[k] === 'string' && credentials[k]), 'Incomplete Skland exchange');
    const { cred } = credentials;
    const verified = (await get(sk + '/cred/validate', 200, { query: { cred } })).data;
    check(verified.nickName === 'Verifier' && verified.isNewUser === false, 'Unexpected Skland identity');
    record('step', { id: 'accounts' });
    selectors(api, (await post(sk + '/accounts', { cred, token: credentials.token })).data);
    record('step', { id: 'password-check-in' });
    const run = status => () => post(sk + '/checkIn', { phone, password }, status);
    await attendance(api, run(200), ['arknights', 'endfield']);
    const before = calls.length;
    providers.rejectLogin = true;
    try { await attendance(api, run(502), []); }
    finally { providers.rejectLogin = false; }
    check(calls.slice(before).join() === 'password-login', 'Must stop after failed game login');
    record('observation', { stoppedAtLogin: true });
}

module.exports = { linked, legacy };
