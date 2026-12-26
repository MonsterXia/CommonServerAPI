const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { connect } = require('node:net');
const { makeProviders } = require('./providers.cjs');

const root = path.resolve(__dirname, '../../../..');
const inRepo = (...parts) => path.join(root, ...parts);
const read = file => fs.readFileSync(file, 'utf8');
const sqlFiles = () => fs.readdirSync(inRepo('migrations')).filter(n => n.endsWith('.sql')).sort();

function fingerprint() {
    const hash = createHash('sha256');
    for (const name of ['package.json', 'package-lock.json', 'tsconfig.json', 'wrangler.jsonc', 'prisma/schema.prisma',
        ...sqlFiles().map(f => 'migrations/' + f),
        ...fs.readdirSync(inRepo('src'), { recursive: true }).sort()
            .filter(f => !/^generated[\\/]/.test(f) && /\.(tsx?|js|json)$/.test(f)).map(f => path.join('src', f))]) {
        hash.update(name.replaceAll('\\', '/')).update('\0').update(fs.readFileSync(inRepo(name))).update('\0');
    }
    return hash.digest('hex');
}

// No real account, credentials, user config, state directory or project dev vars.
function wrangler(tmp, args, proof) {
    const network = path.join(tmp, args[0] + '-connections.txt');
    const env = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: tmp, USERPROFILE: tmp,
        APPDATA: tmp, LOCALAPPDATA: tmp, TMP: tmp, TEMP: tmp, TMPDIR: tmp, XDG_CONFIG_HOME: tmp,
        CI: 'true', WRANGLER_LOG_PATH: path.join(tmp, 'logs'), WRANGLER_SEND_METRICS: 'false',
        CLOUDFLARE_CF_FETCH_ENABLED: 'false', WRANGLER_HIDE_BANNER: 'true', NO_COLOR: '1', VERIFY_CONNECTIONS: network,
        NODE_OPTIONS: `--require "${path.join(__dirname, 'network.cjs').replaceAll('\\', '/')}"`,
    };
    const result = spawnSync(process.execPath, [inRepo('node_modules/wrangler/bin/wrangler.js'), ...args], {
        cwd: tmp, env, encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 4 * 1024 * 1024,
    });
    const observed = fs.existsSync(network) ? read(network).trim().split('\n') : [];
    const count = name => observed.filter(x => x === name).length;
    const denied = observed.filter(event => ['cf-metadata', 'npm', 'other'].includes(event));
    proof.record('wrangler', { args, exit: result.status, observers: count('observer'), denied,
        loopback: count('loopback'), external: count('external') });
    proof.check(result.status === 0, `Wrangler ${args[0]} failed. Check Node, installed dependencies, Prisma generation and local migration SQL.`);
    proof.check(count('observer') > 0 && count('external') === 0 && denied.length === 0, 'Check the Wrangler Node network observations');
}

async function start(instance, proof) {
    const [major, minor] = process.versions.node.split('.').map(Number);
    proof.check(major >= 24 || (major === 22 && minor >= 19), 'Use Node.js 24 as in CI or Node.js 22.19+');
    proof.check(fs.existsSync(inRepo('node_modules/wrangler/bin/wrangler.js')), 'Run npm ci at repository root');
    proof.check(fs.existsSync(inRepo('src/generated/prisma/index.js')), 'Run npx prisma generate at repository root');
    // Prisma aligns columns during generation. Retain whitespace in string literals.
    const schema = file => read(inRepo(file)).trim().replace(/"(?:\\.|[^"\\])*"|\s+/g, part => part[0] === '"' ? part : ' ');
    proof.check(schema('prisma/schema.prisma') === schema('src/generated/prisma/schema.prisma'), 'Stale Prisma client. Run npx prisma generate.');
    const tmp = instance.tmp;
    for (const key of ['TEMP', 'TMP', 'TMPDIR']) process.env[key] = tmp;
    const { Miniflare, Response, Log, LogLevel } = require(require.resolve('miniflare', {
        paths: [path.dirname(require.resolve('wrangler'))],
    }));
    const config = require('typescript').parseConfigFileTextToJson('wrangler.jsonc', read(inRepo('wrangler.jsonc'))).config;
    const db = config.d1_databases.find(b => b.binding === 'DB');
    proof.check(db?.database_name === 'common-server-db' && config.kv_namespaces.some(b => b.binding === 'KV')
        && config.r2_buckets.some(b => b.binding === 'OBS'), 'Expected DB, KV and OBS bindings');
    const id = randomUUID();
    const local = {
        name: 'verify-api', main: inRepo(config.main), tsconfig: inRepo('tsconfig.json'),
        compatibility_date: config.compatibility_date, compatibility_flags: config.compatibility_flags,
        d1_databases: [{ binding: 'DB', database_name: db.database_name, database_id: id }],
    };
    const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, windowsHide: true, encoding: 'utf8' });
    instance.source = fingerprint();
    instance.migrations = sqlFiles();
    proof.record('build', { revision: git.status === 0 ? git.stdout.trim() : null,
        sourceHash: instance.source, node: process.version, compatibilityDate: local.compatibility_date });
    fs.writeFileSync(path.join(tmp, 'wrangler.json'), JSON.stringify(local));
    fs.mkdirSync(path.join(tmp, 'migrations'));
    for (const file of instance.migrations) {
        fs.copyFileSync(inRepo('migrations', file), path.join(tmp, 'migrations', file));
    }
    wrangler(tmp, ['deploy', '--dry-run', '--outdir', 'worker'], proof);
    wrangler(tmp, ['d1', 'migrations', 'apply', db.database_name, '--local', '--persist-to', 'state'], proof);
    const modulesRoot = path.join(tmp, 'worker');
    const modules = {};
    const hash = createHash('sha256');
    for (const file of fs.readdirSync(modulesRoot).sort().filter(f => /\.(js|wasm)$/.test(f))) {
        const wasm = file.endsWith('.wasm');
        const contents = fs.readFileSync(path.join(modulesRoot, file), wasm ? null : 'utf8');
        modules[file] = { type: wasm ? 'wasm' : 'esm', contents };
        hash.update(file).update(contents);
    }
    proof.check(modules['index.js'] && Object.values(modules).some(m => m.type === 'wasm'), 'Expected Worker and Prisma WASM artifacts');
    proof.record('bundle', { sha256: hash.digest('hex'), modules: Object.keys(modules) });
    const providers = makeProviders(Response, proof);
    const text = value => ({ type: 'text', value });
    const env = {
        DB: { type: 'd1', id }, KV: { type: 'kv', id: randomUUID() }, OBS: { type: 'r2', name: 'verify' },
        JWT_SECRET: text(randomUUID()), RESEND_API_KEY: text(randomUUID()), APP_ENV: text('development'),
    };
    const mf = instance.mf = new Miniflare({
        host: '127.0.0.1', port: 0, cf: {}, logRequests: false, log: new Log(LogLevel.NONE),
        enableDevRegistry: false, telemetry: { enabled: false }, handleStructuredLogs() {},
        resourcePersistencePath: path.join(tmp, 'state', 'v3'),
        workers: [{
            config: { name: local.name, compatibilityDate: local.compatibility_date, compatibilityFlags: local.compatibility_flags,
                manifest: { modulesRoot, mainModule: 'index.js', modules }, env, exports: {} },
            dev: { rootPath: tmp, outboundService: { type: 'fetcher', handler: providers.handle } },
        }],
    });
    instance.url = await mf.ready;
    instance.db = await mf.getD1Database('DB', local.name);
    instance.kv = await mf.getKVNamespace('KV', local.name);
    instance.providers = providers;
    // The first UTC day on a new database intentionally blocks delivery. Simulate
    // an earlier cutover once, without creating accounts or issuing sessions.
    await instance.db.prepare("INSERT INTO EmailDailyQuota(day,count) VALUES ('2000-01-01',100)").run();
    proof.record('seed', { earlierQuotaDay: true, accounts: 0 });
}

function portClosed(port) {
    return new Promise(resolve => {
        const socket = connect({ host: '127.0.0.1', port });
        const finish = closed => { socket.destroy(); resolve(closed); };
        socket.once('error', e => finish(e.code === 'ECONNREFUSED'));
        socket.once('connect', () => finish(false));
        socket.setTimeout(1500, () => finish(false));
    });
}

async function stop(instance, proof) {
    const { mf, tmp, url } = instance;
    let disposed = false;
    try {
        await mf?.dispose();
        disposed = true;
    } finally {
        // The only recursive removal target is this invocation's mkdtemp directory.
        const parent = path.dirname(proof.directory);
        proof.check(path.dirname(tmp) === parent && /^\.worker-[a-zA-Z0-9]{6}$/.test(path.basename(tmp))
            && fs.realpathSync(tmp) === tmp && !fs.lstatSync(tmp).isSymbolicLink(), 'Refusing unexpected scratch directory');
        fs.rmSync(tmp, { recursive: true, maxRetries: 6, retryDelay: 150 });
        const listenerClosed = url ? await portClosed(Number(url.port)) : null;
        const scratchRemoved = !fs.existsSync(tmp);
        proof.record('cleanup', { disposed, listenerClosed, scratchRemoved });
        proof.check(disposed && listenerClosed !== false && scratchRemoved, 'Cleanup did not complete');
    }
}

module.exports = { start, stop, fingerprint };
