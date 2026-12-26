async function catalog({ get, check, record, providers }) {
    const before = providers.calls.length;
    record('step', { id: 'health' });
    const health = (await get('/')).data;
    check(Object.keys(health).length === 1 && health.message === 'Common Server API is running.', 'Unexpected health body');
    record('step', { id: 'contract' });
    const spec = (await get('/openapi.json')).data;
    await require('@apidevtools/swagger-parser').validate(structuredClone(spec), { resolve: { external: false } });
    const ids = Object.values(spec.paths).flatMap(entry => Object.values(entry).map(op => op.operationId));
    check(ids.length === 32 && ids.every(Boolean) && new Set(ids).size === 32, 'Expected 32 distinct operation IDs');
    check(!JSON.stringify(spec.paths).includes('setAdmin'), 'Internal route published');
    const auth = spec.components.securitySchemes;
    for (const [scheme, name] of [[auth.UserCookie, 'auth_token'], [auth.PostAdminCookie, 'post_auth_token']]) {
        check(scheme.in === 'cookie' && scheme.name === name, 'Expected cookie security scheme');
    }
    for (const method of ['post', 'delete']) {
        const security = spec.paths['/post/admin/binding'][method].security;
        check(security.length === 1 && security[0].UserCookie && security[0].PostAdminCookie, 'Dual-cookie binding contract');
    }
    record('step', { id: 'docs' });
    const html = (await get('/docs')).data;
    check(html.includes('CommonServerAPI') && html.includes('Swagger UI') && html.includes('/openapi.json'), 'Swagger document link');
    check(html.includes('swagger-ui-dist@5.33.1') && /persistAuthorization["']?\s*:\s*false/.test(html)
        && /withCredentials["']?\s*:\s*true/.test(html) && /validatorUrl["']?\s*:\s*["']["']/.test(html)
        && /queryConfigEnabled["']?\s*:\s*false/.test(html), 'Swagger version or privacy settings');
    check(providers.calls.length === before, 'Unexpected service call when reading the catalog');
    record('observation', { distinctOperations: ids.length, dualCookies: true, swaggerLink: true, providerCalls: 0 });
}

const { account, administrators } = require('./accounts.cjs');
const { linked, legacy } = require('./games.cjs');
module.exports = { catalog, account, post: administrators, linked, legacy };
