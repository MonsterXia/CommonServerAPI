// NODE_OPTIONS preloads this only into Wrangler and its Node subprocesses.
const { subscribe } = require('node:diagnostics_channel');
const { appendFileSync } = require('node:fs');
const { Socket } = require('node:net');
const mark = event => appendFileSync(process.env.VERIFY_CONNECTIONS, event + '\n');
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = typeof options === 'object' ? options.host : typeof options === 'number' ? args[1] : undefined;
    if (typeof host === 'string' && host !== 'localhost' && !loopback.has(host)) {
        // Use static categories only. Never record addresses, credentials or URLs.
        mark(host === 'workers.cloudflare.com' ? 'cf-metadata' : host === 'registry.npmjs.org' ? 'npm' : 'other');
        throw new Error('Wrangler must only use loopback during verification');
    }
    return Reflect.apply(connect, this, args);
};
mark('observer');
subscribe('net.client.socket', ({ socket }) => {
    socket.once('connect', () => {
        if (socket.remoteAddress) mark(loopback.has(socket.remoteAddress) ? 'loopback' : 'external');
    });
});
