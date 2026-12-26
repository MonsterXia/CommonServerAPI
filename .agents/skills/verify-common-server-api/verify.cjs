#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { start, stop } = require('./lib/worker.cjs');
const { client } = require('./lib/client.cjs');
const journeys = require('./lib/journeys.cjs');

const usage = 'doctor | run <' + [...Object.keys(journeys), 'all'].join('|') + '> | shell';
class CheckFailure extends Error {}

function createProof() {
    const parent = process.env.COMMON_SERVER_API_EVIDENCE_DIR || path.resolve(__dirname, '../../../build/verification');
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    const directory = fs.mkdtempSync(path.join(fs.realpathSync(parent), 'proof-'));
    const events = path.join(directory, 'events.jsonl');
    const summary = {
        status: 'running', features: [], commands: [], requests: 0, assertions: 0,
        providerCalls: 0, wrangler: [], started: new Date().toISOString(),
    };
    const proof = { directory, summary, feature: 'launch' };
    proof.record = (event, details) => {
        if (event === 'request') summary.requests++;
        if (event === 'provider') summary.providerCalls++;
        if (event === 'wrangler') summary.wrangler.push(details);
        if (event === 'command') summary.commands.push(details.command);
        if (['build', 'bundle', 'ready', 'coverage', 'cleanup'].includes(event)) summary[event] = details;
        fs.appendFileSync(events, JSON.stringify({ at: new Date().toISOString(), feature: proof.feature, event, ...details }) + '\n');
    };
    proof.check = (condition, message) => {
        if (!condition) throw new CheckFailure(message);
        summary.assertions++;
    };
    proof.save = () => fs.writeFileSync(path.join(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
    proof.fail = error => {
        // Raw exceptions can include credential-bearing URLs, SQL or response bodies.
        const location = error?.stack?.match(/(?:verify|worker|client|providers|journeys|accounts|games)\.cjs:\d+:\d+/)?.[0];
        const message = error instanceof CheckFailure ? error.message
            : 'Unexpected runtime error' + (location ? ' at ' + location : '') + '. Check the final event and rerun doctor.';
        summary.failure = { feature: proof.feature, message };
        summary.status = 'failed';
        proof.record('failed', { message });
        console.error('FAIL', proof.feature, message);
        process.exitCode = 1;
    };
    proof.save();
    return proof;
}

async function main(args) {
    const isRun = a => a.length === 2 && a[0] === 'run' && (a[1] === 'all' || Object.hasOwn(journeys, a[1]));
    if (!(args.length === 1 && ['doctor', 'shell'].includes(args[0])) && !isRun(args)) {
        console.log('Usage: node .agents/skills/verify-common-server-api/verify.cjs ' + usage);
        if (args[0] !== '--help') process.exitCode = 2;
        return;
    }
    const proof = createProof();
    console.log('EVIDENCE', proof.directory);
    const instance = {};
    let lines, interrupted = false;
    const interrupt = () => { interrupted = true; lines?.close(); };
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    try {
        instance.tmp = fs.mkdtempSync(path.join(path.dirname(proof.directory), '.worker-'));
        proof.record('launch', { scratch: path.basename(instance.tmp), mode: args[0], pid: process.pid });
        proof.record('command', { command: args.join(' ') });
        await start(instance, proof);
        proof.check(!interrupted, 'Interrupted');
        const api = client(instance, proof);
        const drive = async name => {
            await api.doctor();
            for (const feature of name === 'all' ? Object.keys(journeys) : [name]) {
                proof.check(!interrupted, 'Interrupted');
                proof.feature = feature;
                proof.record('begin', {});
                await journeys[feature](api);
                proof.check(instance.providers.blocked === 0, 'Unexpected outbound request');
                proof.summary.features.push(feature);
                proof.record('passed', {});
                console.log('PASS', feature);
            }
            api.coverage(name === 'all');
            proof.save();
        };
        if (isRun(args)) await drive(args[1]);
        else await api.doctor();
        if (args[0] === 'shell' && !interrupted) {
            console.log('Commands: doctor | run <feature> | run all | quit');
            lines = readline.createInterface({ input: process.stdin, terminal: false });
            for await (const line of lines) {
                const command = line.trim().split(/\s+/);
                if (interrupted) break;
                if (line.trim() === '') continue;
                proof.feature = 'shell';
                if (!isRun(command) && !['doctor', 'quit'].includes(line.trim())) throw new CheckFailure('Unknown shell command');
                proof.record('command', { command: command.join(' ') });
                if (line.trim() === 'quit') break;
                if (line.trim() === 'doctor') await api.doctor();
                else await drive(command[1]);
            }
        }
        proof.check(!interrupted, 'Interrupted');
        proof.check(instance.providers.blocked === 0, 'Unexpected outbound request');
        proof.summary.status = 'passed';
    } catch (error) {
        proof.fail(error);
    } finally {
        lines?.close();
        proof.feature = 'cleanup';
        try { if (instance.tmp) await stop(instance, proof); } catch (error) { proof.fail(error); }
        proof.summary.finished = new Date().toISOString();
        proof.summary.exitCode = process.exitCode || 0;
        proof.save();
        process.off('SIGINT', interrupt);
        process.off('SIGTERM', interrupt);
        console.log(proof.summary.status.toUpperCase(), path.join(proof.directory, 'summary.json'));
    }
}

main(process.argv.slice(2)).catch(() => {
    console.error('Cannot start or write verification evidence. Check the output directory and Node installation.');
    process.exitCode = 1;
});
