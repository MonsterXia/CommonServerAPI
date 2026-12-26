const { randomUUID, randomInt } = require('node:crypto');

// This is the Worker outboundService. No request is forwarded. Match the
// actual method, origin and wire fields even when the route itself returns 2xx.
function makeProviders(Response, proof) {
    const phone = '1' + randomInt(100000, 999999) + randomInt(1000, 9999);
    const password = randomUUID() + 'Aa!';
    const token = randomUUID(), code = randomUUID();
    const credentials = { cred: randomUUID(), token: randomUUID(), userId: randomUUID() };
    const mail = [], calls = [];
    const state = { phone, password, calls, mail, sms: null, limitEndfield: false, rejectLogin: false, blocked: 0 };
    const hg = 'https://as.hypergryph.com';
    const sk = 'https://zonai.skland.com';
    const ok = data => Response.json({ code: 0, data });
    const success = data => Response.json({ status: 0, data, msg: 'OK' });

    function hit(action) {
        calls.push(action);
        proof.record('provider', { action });
    }

    async function route(request) {
        const url = new URL(request.url);
        const key = `${request.method} ${url.origin}${url.pathname}`;
        const check = condition => { if (!condition) throw new Error('Invalid upstream request'); };
        if (key === 'POST https://api.resend.com/emails') {
            const { to, html } = await request.json();
            const email = Array.isArray(to) ? to[0] : to;
            check(email.endsWith('@example.com') && request.headers.has('authorization'));
            const link = html.match(/http:\/\/localhost:5173\/server\/register\/username\/([^/]+)\/([a-f0-9]{32})/i);
            const digits = html.match(/>(\d{6})</)?.[1];
            check(link ? decodeURIComponent(link[1]) === email : Boolean(digits));
            mail.push({ email, value: link ? link[2] : digits });
            hit(link ? 'post-mail' : 'code-mail');
            return Response.json({ id: randomUUID() });
        }
        if (url.origin === hg) {
            const payload = request.method === 'POST' ? await request.json() : {};
            switch (key) {
                case `POST ${hg}/general/v1/send_phone_code`:
                    check(payload.phone === phone && payload.type === 2);
                    state.sms = String(randomInt(100000, 1000000));
                    hit('sms');
                    return success({});
                case `POST ${hg}/user/auth/v2/token_by_phone_code`:
                    check(payload.phone === phone && state.sms && payload.code === state.sms);
                    state.sms = null;
                    hit('sms-login');
                    return success({ token });
                case `POST ${hg}/user/auth/v1/token_by_phone_password`:
                    check(payload.phone === phone && payload.password === password);
                    hit('password-login');
                    return state.rejectLogin ? Response.json({ status: 1 }) : success({ token });
                case `GET ${hg}/user/info/v1/basic`:
                    check(url.searchParams.get('token') === token);
                    hit('token-info');
                    return success({ hgId: 'demo', phone, email: null, identityNum: '', identityName: '',
                        isMinor: false, isLatestUserAgreement: true });
                case `POST ${hg}/user/oauth2/v2/grant`:
                    check(payload.token === token && payload.type === 0 && payload.appCode);
                    hit('grant');
                    return success({ code });
            }
        }
        if (key === `POST ${sk}/api/v1/user/auth/generate_cred_by_code`) {
            const payload = await request.json();
            check(payload.code === code && payload.kind === 1);
            hit('exchange');
            return ok(credentials);
        }
        check(url.origin === sk && request.headers.get('cred') === credentials.cred);
        if (key === `GET ${sk}/api/v1/user/check`) {
            hit('credential-info');
            return ok({ policyList: [], isNewUser: false, nickName: 'Verifier' });
        }
        check(request.headers.has('sign') && request.headers.has('timestamp'));
        if (url.pathname.includes('/endfield/')) {
            check(request.headers.get('sk-game-role') === '3_202_2');
            if (request.method === 'GET') {
                check(url.searchParams.get('roleId') === '202' && url.searchParams.get('serverId') === '2'
                    && url.searchParams.get('userId') === credentials.userId);
            }
        }
        switch (key) {
            case `GET ${sk}/api/v1/game/player/binding`:
                hit('roles');
                return ok({ list: [
                    { appCode: 'arknights', bindingList: [{ uid: 101, channelMasterId: 1, nickName: 'Doctor' }] },
                    { appCode: 'endfield', bindingList: [{ roles: [{ roleId: 202, serverId: 2, nickname: 'Operator' }] }] },
                ] });
            case `GET ${sk}/api/v1/game/player/info`:
                check(url.searchParams.get('uid') === '101');
                hit('arknights-profile');
                return ok({ status: { level: 17, mainStageProgress: '' } });
            case `GET ${sk}/web/v1/game/endfield/card/detail`:
                hit('endfield-profile');
                return ok({ detail: { base: { level: 23 }, achieve: { achieveMedals: [] } } });
            case `GET ${sk}/web/v1/game/endfield/card/war-echoes`:
                hit('war-echoes');
                return ok({ warEchoes: {} });
            case `GET ${sk}/web/v1/game/endfield/card/indie-hard`:
                hit('monolith');
                return ok({ indieHard: {} });
            case `POST ${sk}/api/v1/game/attendance`: {
                const b = await request.json();
                check(b.uid === '101' && b.gameId === '1');
                hit('arknights-attendance');
                return ok({ awards: [{ resource: { id: 'item', name: 'Reward' }, count: 1 }] });
            }
            case `POST ${sk}/web/v1/game/endfield/attendance`:
                check((await request.text()) === '');
                hit('endfield-attendance');
                if (state.limitEndfield) return Response.json({ code: 429 }, { status: 429 });
                return ok({ awardIds: [], resourceInfoMap: {} });
        }
        throw new Error('Unknown outbound request');
    }

    state.handle = async request => {
        try {
            return await route(request);
        } catch {
            state.blocked++;
            hit('blocked');
            return Response.json({ code: 502, status: 1 }, { status: 502 });
        }
    };
    return state;
}

module.exports = { makeProviders };
