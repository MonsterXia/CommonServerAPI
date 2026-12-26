import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Context } from 'hono';
import { sendPasswordResetCode } from '@/service/user/passwordResetService';
import { sendRegistrationCode } from '@/service/user/registrationService';
import { planEmailNormalization } from '../../scripts/prepare-email-normalization';
import { wrapTestDatabase } from '../helpers/d1';

const sendMail = vi.hoisted(() => vi.fn());
vi.mock('@/lib/emailManager', () => ({ getEmailManager: () => ({ sendEmail: sendMail }) }));

const root = fileURLToPath(new NodeURL('../../', import.meta.url));
const files = readdirSync(root + 'migrations').filter(name => name.endsWith('.sql')).sort();
let db: DatabaseSync;
const run = (path: string) => db.exec(readFileSync(root + path, 'utf8'));
function apply(from: number, through: number) {
    for (const file of files) {
        const number = Number(file.slice(0, 4));
        if (number < from || number > through) continue;
        db.exec('BEGIN');
        try {
            run('migrations/' + file);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }
}
const stage = () => run('scripts/legacy-hypergryph/stage.sql');
const preflight = () => planEmailNormalization([{
    success: true,
    results: db.prepare(readFileSync(root + 'scripts/email-preflight.sql', 'utf8')).all(),
}]);
const user = (username: string, email: string | null) => db.prepare(
    'INSERT INTO User(username,email,password,updatedAt) VALUES (?,?,?,CURRENT_TIMESTAMP)'
).run(username, email, crypto.randomUUID());

beforeEach(() => { db = new DatabaseSync(':memory:'); });
afterEach(() => db.close());

it.each([2, 3])('restores every verified binding from migration %i with its owner, token and timestamps', version => {
    apply(1, version);
    user('first', null);
    user('second', null);
    const seed = db.prepare('INSERT INTO HypergryphAccount(userId,token,updatedAt) VALUES (?,?,CURRENT_TIMESTAMP)');
    seed.run(1, crypto.randomUUID());
    seed.run(2, crypto.randomUUID());
    const rows = () => db.prepare('SELECT userId,token,createdAt,updatedAt FROM HypergryphAccount ORDER BY userId').all();
    const original = rows();
    run('scripts/legacy-hypergryph/setup.sql');
    const map = db.prepare('INSERT INTO _CommonServerAPI_0004_phones(id,userId,phone) VALUES (?,?,?)');
    map.run(1, 1, '13800000001');
    expect(stage).toThrow(/NOT NULL/);
    expect(rows()).toEqual(original);
    expect(() => map.run(2, 2, '13800000001')).toThrow(/UNIQUE/);
    expect(() => map.run(2, 2, 'invalid')).toThrow(/CHECK/);
    map.run(2, 2, '13800000002');
    db.exec("CREATE TRIGGER interrupted BEFORE DELETE ON HypergryphAccount BEGIN SELECT RAISE(ABORT,'interrupted'); END");
    expect(stage).toThrow(/interrupted/);
    expect(rows()).toEqual(original);
    db.exec('DROP TRIGGER interrupted');
    stage();
    expect(rows()).toHaveLength(0);
    expect(db.prepare('SELECT count(*) AS n FROM _CommonServerAPI_0004_staged').get()?.n).toBe(2);
    apply(version + 1, 9);
    expect(rows()).toEqual(original);
    expect(db.prepare('SELECT phone FROM HypergryphAccount ORDER BY userId').all().map(r => r.phone))
        .toEqual(['13800000001', '13800000002']);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '_CommonServerAPI_0004_%'").all()).toEqual([]);
});

it('does not overwrite a newer binding or discard staged data on a restore conflict', () => {
    apply(1, 3);
    user('first', null);
    db.prepare('INSERT INTO HypergryphAccount(userId,token,updatedAt) VALUES (1,?,CURRENT_TIMESTAMP)').run(crypto.randomUUID());
    run('scripts/legacy-hypergryph/setup.sql');
    db.exec("INSERT INTO _CommonServerAPI_0004_phones VALUES (1,1,'13800000001')");
    stage();
    apply(4, 7);
    db.prepare("INSERT INTO HypergryphAccount(phone,userId,token,updatedAt) VALUES ('13800000002',1,?,CURRENT_TIMESTAMP)").run(crypto.randomUUID());
    expect(() => apply(8, 8)).toThrow(/UNIQUE/);
    expect(db.prepare('SELECT phone FROM HypergryphAccount').get()?.phone).toBe('13800000002');
    expect(db.prepare('SELECT phone FROM _CommonServerAPI_0004_staged').get()?.phone).toBe('13800000001');
});

it('normalizes mixed-case legacy email in both namespaces, preserves NULLs and restores password resets', async () => {
    apply(1, 7);
    user('old', '  Sample@Example.COM\t');
    user('other', null);
    user('another', null);
    db.prepare('INSERT INTO PostAdmin(email,password,updatedAt) VALUES (?,?,CURRENT_TIMESTAMP)')
        .run('Sample@Example.COM', crypto.randomUUID());
    apply(8, 9);
    for (const table of ['User', 'PostAdmin']) {
        expect(db.prepare(`SELECT id FROM ${table} WHERE email=?`).get('sample@example.com')?.id).toBe(1);
    }
    expect(db.prepare('SELECT count(*) AS n FROM User WHERE email IS NULL').get()?.n).toBe(2);
    expect(() => user('duplicate', 'sample@example.com')).toThrow(/UNIQUE/);
    const c = { env: { DB: wrapTestDatabase(db).db, JWT_SECRET: crypto.randomUUID() } } as Context;
    sendMail.mockReset().mockResolvedValue({ error: null });
    expect((await sendPasswordResetCode(c, { username: 'old', email: 'Sample@Example.COM' })).httpStatus).toBe(200);
    expect(sendMail.mock.calls[0][0]).toBe('sample@example.com');
    expect((await sendRegistrationCode(c, 'sample@example.com')).httpStatus).toBe(409);
    expect(sendMail).toHaveBeenCalledTimes(1);
});

it('stops on ambiguous canonical email ownership and preserves both users', () => {
    apply(1, 8);
    const emails = ['Mixed@example.com', 'MIXED@EXAMPLE.com'];
    emails.forEach((email, index) => user('user-' + index, email));
    expect(preflight).toThrow(/User for IDs 1 and 2/);
    expect(() => apply(9, 9)).toThrow(/UNIQUE/);
    expect(db.prepare('SELECT email FROM User ORDER BY id').all().map(r => r.email)).toEqual(emails);
});

it('prepares exact Unicode updates without crossing identities or overwriting a newer address', () => {
    apply(1, 7);
    const email = "\u3000O'HÄRA@EXAMPLE.COM\u00a0";
    user('unicode', email);
    user('ascii', '  ASCII@Example.COM ');
    user('none', null);
    db.prepare('INSERT INTO PostAdmin(email,password,updatedAt) VALUES (?,?,CURRENT_TIMESTAMP)')
        .run(email, crypto.randomUUID());
    const { checked, changes } = preflight();
    expect(checked).toBe(3);
    expect(changes).toHaveLength(2);
    db.exec("UPDATE PostAdmin SET email='new@example.com' WHERE id=1");
    db.exec(changes.join('\n'));
    expect(preflight().changes).toEqual([]);
    apply(8, 9);
    expect(db.prepare('SELECT email FROM User ORDER BY id').all().map(r => r.email))
        .toEqual(["o'hära@example.com", 'ascii@example.com', null]);
    expect(db.prepare('SELECT email FROM PostAdmin').get()?.email).toBe('new@example.com');
});

it('stops on incomplete exports and Unicode collisions without printing addresses', () => {
    const row = { kind: 'PostAdmin', id: 1, email: 'Üser@example.com', total: 2 };
    const plan = (results: unknown[]) => planEmailNormalization([{ success: true, results }]);
    expect(() => plan([row])).toThrow(/Incomplete/);
    expect(() => plan([{ ...row, kind: 'Other' }])).toThrow(/Expected/);
    expect(() => plan([row, { ...row, email: 'üser@example.com', id: 2 }])).toThrow(
        'Email conflict in PostAdmin for IDs 1 and 2. Resolve ownership before migration.',
    );
});
