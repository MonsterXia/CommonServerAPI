const { randomUUID } = require('node:crypto');

const password = () => randomUUID() + 'Aa!';
const usernamePath = '/user/username/{username}/exist';

function session(api, response, name) {
    const pair = response.setCookie.split(';')[0];
    api.check(pair.startsWith(name + '=') && pair.length > name.length + 1 && /;\s*HttpOnly/i.test(response.setCookie),
        name + ' missing or not HttpOnly');
    return pair;
}

function cleared(api, response, name) {
    api.check(response.setCookie.startsWith(name + '=;') && /;\s*Max-Age=0\b/i.test(response.setCookie),
        name + ' not cleared');
}

async function rows(api, sql, key, expected, table) {
    const n = await api.db.prepare(sql).bind(key).first('n');
    api.record('rows', { table, count: n });
    api.check(n === expected, 'Unexpected row count for ' + table);
}

function delivered(api, before, email) {
    const mail = api.providers.mail;
    api.check(mail.length === before + 1 && mail.at(-1).email === email, 'Expected one matching local email');
    return mail.at(-1).value;
}

async function quota(api) {
    const sent = await api.db.prepare("SELECT sum(count) AS n FROM EmailDailyQuota WHERE day <> '2000-01-01'").first('n');
    api.record('observation', { reserved: sent, captured: api.providers.mail.length });
    api.check(sent === api.providers.mail.length, 'Mail quota and captured deliveries disagree');
}

async function register(api) {
    const { get, post, check, record, providers } = api;
    record('step', { id: 'register' });
    const username = 'qa' + randomUUID().slice(0, 8);
    const email = username + '@example.com';
    const original = password();
    check((await get(usernamePath, 200, { username })).data === false, 'Expected a fresh username');
    const before = providers.mail.length;
    await post('/user/email/verify', { email: email.toUpperCase(), type: 'register' });
    await post('/user/email/verify', { email, type: 'register' }, 429);
    const pending = n => rows(api, 'SELECT count(*) AS n FROM RegistrationChallenge WHERE email=?', email, n, 'RegistrationChallenge');
    await pending(1);
    const registrationCode = delivered(api, before, email);
    const created = await post('/user/register', { username, email, password: original, registrationCode }, 201);
    const { user, token } = created.data;
    check(user.username === username && user.email === email && user.sessionVersion === 0 && !('password' in user), 'Registration result');
    const cookie = session(api, created, 'auth_token');
    check(cookie === 'auth_token=' + token, 'Registration session mismatch');
    await pending(0);
    await rows(api, 'SELECT count(*) AS n FROM User WHERE email=?', email, 1, 'User');
    check((await get(usernamePath, 200, { username })).data === true, 'Username not registered');
    const current = (await get('/user/current', 200, { cookie })).data;
    check(current.username === username && current.id === user.id && current.isAdmin === false
        && current.hypergryphAccount === null && current.postAdmin === null, 'Fresh account state');
    await quota(api);
    return { username, email, original, cookie, id: user.id };
}

async function account(api) {
    const { get, post, check, record, providers, db, kv } = api;
    const { username, email, original, cookie } = await register(api);
    record('step', { id: 'legacy-mail' });
    const before = providers.mail.length;
    const legacy = { email, type: 'reset_password' };
    await post('/user/email/verify', legacy);
    await post('/user/email/verify', legacy, 429);
    const value = await kv.get('email-verification-code-' + email + '-reset_password');
    check(value && value === delivered(api, before, email), 'KV verification code does not match mail');
    record('observation', { kvMatchesDelivery: true });

    record('step', { id: 'reset' });
    const start = providers.mail.length;
    await post('/user/password/reset/code', { username: username + 'unknown', email });
    check(providers.mail.length === start, 'Unknown user received reset mail');
    await post('/user/password/reset/code', { username, email });
    await post('/user/password/reset/code', { username, email });
    const code = delivered(api, start, email);
    const pending = n => rows(api, 'SELECT count(*) AS n FROM PasswordResetChallenge WHERE username=?', username, n, 'PasswordResetChallenge');
    await pending(1);
    const reset = { username, email, password: password(), code };
    cleared(api, await post('/user/password/reset', reset), 'auth_token');
    await post('/user/password/reset', reset, 400);
    await pending(0);
    const version = await db.prepare('SELECT sessionVersion FROM User WHERE username=?').bind(username).first('sessionVersion');
    check(version === 1, 'Session version must increment exactly once');
    await get('/user/current', 401, { cookie });
    record('observation', { sessionVersion: version, oldSessionRejected: true });
    await quota(api);

    record('step', { id: 'session' });
    await post('/user/login', { username, password: original }, 403);
    const login = await post('/user/login', { username, password: reset.password });
    const fresh = session(api, login, 'auth_token');
    check(fresh === 'auth_token=' + login.data.token && fresh !== cookie, 'Fresh login session');
    check((await get('/user/current', 200, { cookie: fresh })).data.username === username, 'New login identity');
    cleared(api, await post('/user/logout', undefined, 200, fresh), 'auth_token');
    await get('/user/current', 401);
    record('observation', { newSessionAccepted: true, cookieCleared: true });
}

async function administrators(api) {
    const { post, get, request, check, record, db, providers } = api;
    const user = await register(api);
    const base = '/post/admin';
    const email = 'post' + randomUUID().slice(0, 8) + '@example.com';
    const details = { email, password: password() };
    const available = async () => (await post(base + '/register/valid-email', { email })).data;
    const pending = n => rows(api, 'SELECT count(*) AS n FROM PostAdminRegistration WHERE email=?', email, n, 'PostAdminRegistration');

    record('step', { id: 'invitation' });
    check(await available() === true, 'Fresh Post email should be available');
    const before = providers.mail.length;
    check((await post(base + '/register/init', details)).data === null, 'Unexpected registration initiation data');
    await post(base + '/register/init', details, 409);
    check(await available() === false, 'Pending Post email should be reserved');
    await pending(1);
    const link = { email, token: delivered(api, before, email) };
    const admin = (await post(base + '/register/validate', link, 201)).data;
    check(admin.email === email && admin.userId === null, 'New Post administrator state');
    await post(base + '/register/validate', link, 410);
    await pending(0);
    await rows(api, 'SELECT count(*) AS n FROM PostAdmin WHERE email=?', email, 1, 'PostAdmin');
    check(await available() === false, 'Registered Post email should be unavailable');
    await quota(api);

    record('step', { id: 'admin-login' });
    const login = await post(base + '/login', details);
    const cookie = session(api, login, 'post_auth_token');
    check(login.data.id === admin.id, 'Post login identity');
    await get(base + '/current', 401, { cookie: user.cookie });
    await get('/user/current', 401, { cookie });
    const verifyLink = async linked => {
        const adminView = (await get(base + '/current', 200, { cookie })).data;
        const userView = (await get('/user/current', 200, { cookie: user.cookie })).data;
        const row = await db.prepare('SELECT userId FROM PostAdmin WHERE id=?').bind(admin.id).first();
        check(adminView.id === admin.id && adminView.userId === (linked ? user.id : null)
            && row?.userId === adminView.userId, 'Administrator link disagrees with D1');
        check(linked ? userView.postAdmin?.id === admin.id : userView.postAdmin === null, 'User link disagrees with administrator');
        record('observation', { linked, bothViewsMatchD1: true });
    };
    await verifyLink(false);
    for (const method of ['POST', 'DELETE']) {
        const linking = method === 'POST';
        record('step', { id: linking ? 'bind' : 'unbind' });
        for (const only of [user.cookie, cookie]) await request(method, base + '/binding', 401, { cookie: only });
        await verifyLink(!linking);
        const result = await request(method, base + '/binding', 200, { cookie: user.cookie + '; ' + cookie });
        check(result.data.userId === (linking ? user.id : null), 'Binding response');
        await verifyLink(linking);
    }
    record('step', { id: 'admin-logout' });
    cleared(api, await post(base + '/logout', undefined, 200, cookie), 'post_auth_token');
    await get(base + '/current', 401);
    await get('/user/current', 200, { cookie: user.cookie });
    record('observation', { adminCookieCleared: true, userSessionActive: true });
}

module.exports = { account, register, administrators, rows };
