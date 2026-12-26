const { fingerprint } = require('./worker.cjs');

function client(instance, proof) {
    const { db, url, providers } = instance;
    const covered = new Set();
    const { check, record } = proof;
    let operations = new Map();

    // Never store request values, response text, query strings or Set-Cookie.
    async function request(method, path, expected, { body, cookie, query, username, emptyJson = false } = {}) {
        const route = method + ' ' + path;
        const endpoint = new URL(path.replace('{username}', encodeURIComponent(username || '')), url);
        if (query) endpoint.search = new URLSearchParams(query);
        check(endpoint.origin === url.origin && url.hostname === '127.0.0.1', 'Only the owned loopback Worker can be driven');
        const identities = [];
        if (cookie?.startsWith('auth_token=')) identities.push('user');
        if (cookie?.includes('post_auth_token=')) identities.push('post');
        const action = { route, expected, identities };
        if (['register', 'reset_password'].includes(body?.type)) action.verificationType = body.type;
        if (['sms', 'password'].includes(body?.method)) action.method = body.method;
        if (emptyJson) action.emptyJson = true;
        if (body) action.fields = Object.keys(body);
        if (body?.roles) action.requestedRoles = body.roles.length;
        if (query) action.queryFields = Object.keys(query);
        record('request', action);
        const headers = { Origin: 'http://localhost:5173' };
        if (cookie) headers.Cookie = cookie;
        if (body || emptyJson) headers['Content-Type'] = 'application/json';
        const response = await fetch(endpoint, {
            method, headers, body: emptyJson ? '' : JSON.stringify(body),
            redirect: 'error', signal: AbortSignal.timeout(15000),
        });
        const raw = await response.text();
        const isHTML = path === '/docs';
        const business = !['/', '/openapi.json', '/docs'].includes(path);
        const isPrivate = ['/game/hypergryph/account/check-in', '/game/hypergryph/account/overview'].includes(path);
        const privateCache = response.headers.get('cache-control') === 'private, no-store';
        const setCookie = response.headers.get('set-cookie') || '';
        let json;
        if (!isHTML) {
            try { json = JSON.parse(raw); } catch { /* record status before reporting a format error */ }
        }
        const envelope = Number.isInteger(json?.httpStatus) ? json.httpStatus : null;
        const credentialedCors = response.headers.get('access-control-allow-origin') === headers.Origin
            && response.headers.get('access-control-allow-credentials') === 'true';
        record('response', { route, status: response.status, bytes: Buffer.byteLength(raw), credentialedCors,
            ...(business && { httpStatus: envelope }),
            ...(setCookie && { cookieAction: /Max-Age=0\b/i.test(setCookie) ? 'clear' : 'set', httpOnly: /HttpOnly/i.test(setCookie) }),
            ...(isPrivate && { privateCache }) });
        check(providers.blocked === 0, 'Unexpected provider request or wire format. Inspect the last action and provider contract.');
        check(response.status === expected, `${route} expected HTTP ${expected}, received ${response.status}`);
        check(credentialedCors, route + ' development origin or credentials not allowed');
        if (business) check(operations.get(route)?.[expected], route + ' status missing in OpenAPI');
        check(response.headers.get('content-type')?.includes(isHTML ? 'text/html' : 'application/json'), route + ' content type');
        if (isPrivate) check(privateCache, route + ' private cache policy');
        if (!isHTML) check(json && typeof json === 'object', route + ' JSON object');
        if (business) {
            check(envelope === expected && typeof json.message === 'string', route + ' response envelope');
            check(expected >= 400 ? 'error' in json && !('data' in json) : 'data' in json && !('error' in json),
                route + ' data/error fields');
            if (expected < 400 && !['/user/register', '/user/login'].includes(path)
                && !path.startsWith('/game/hypergryph/token/') && path !== '/game/hypergryph/skLand/cred') {
                check(!/"(?:password|passwordHash|token|tokenHash|cred|codeHash)"\s*:/.test(raw), route + ' public fields');
            }
        }
        if (expected < 400 && operations.has(route) && proof.feature !== 'doctor') covered.add(route);
        return { data: business ? json.data : isHTML ? raw : json, setCookie };
    }

    const get = (path, expected = 200, options) => request('GET', path, expected, options);
    const post = (path, body, expected = 200, cookie) => request('POST', path, expected, { body, cookie });
    async function doctor() {
        proof.feature = 'doctor';
        covered.clear();
        const address = await instance.mf.ready;
        check(address.origin === url.origin && address.hostname === '127.0.0.1' && address.port, 'Worker address ownership');
        check(fingerprint() === instance.source, 'Source changed. Exit and relaunch the Worker.');
        const { results } = await db.prepare('SELECT name FROM d1_migrations ORDER BY name').all();
        check(JSON.stringify(results.map(r => r.name)) === JSON.stringify(instance.migrations), 'Incomplete D1 migrations');
        check(!(await db.prepare('PRAGMA foreign_key_check').all()).results.length, 'D1 foreign key check');
        const quota = await db.prepare("SELECT count FROM EmailDailyQuota WHERE day='2000-01-01'").first();
        check(quota?.count === 100, 'Earlier quota day is missing');
        const outbound = providers.calls.length;
        check((await get('/')).data.message === 'Common Server API is running.', 'Health response');
        const spec = (await get('/openapi.json')).data;
        check(spec.info.title === 'CommonServerAPI' && spec.openapi === '3.0.3', 'Wrong application or API version');
        operations = new Map(Object.entries(spec.paths).flatMap(([path, entry]) =>
            Object.entries(entry).filter(([, op]) => op.operationId).map(([method, op]) => [method.toUpperCase() + ' ' + path, op.responses])));
        check(operations.size === 32, 'Public operation count changed. Reconcile the feature map.');
        const exists = await get('/user/username/{username}/exist', 200, { username: 'verification-probe' });
        check(exists.data === false, 'Unexpected database contents or failed Prisma read');
        await get('/user/current', 401);
        await get('/post/admin/current', 401);
        check(providers.calls.length === outbound, 'Doctor unexpectedly called a provider');
        record('ready', { url: url.origin, migrations: results.length, operations: operations.size, anonymousSessions: 'rejected' });
        proof.save();
        console.log(`READY ${url.origin}   D1 ${results.length} migrations   OpenAPI ${operations.size} operations`);
    }

    function coverage(requireAll) {
        const missing = [...operations.keys()].filter(route => !covered.has(route));
        record('coverage', { successfulOperations: covered.size, published: operations.size, missing });
        if (requireAll) check(missing.length === 0, 'Missing successful entry points. See coverage in events.jsonl.');
    }
    return { check, record, request, get, post, doctor, coverage, db, kv: instance.kv, providers };
}

module.exports = { client };
