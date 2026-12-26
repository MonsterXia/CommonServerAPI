import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { normalizeEmail } from '../src/common/validation/email';

const exportSchema = z.tuple([z.object({
    success: z.literal(true),
    results: z.array(z.object({
        kind: z.enum(['User', 'PostAdmin']),
        id: z.number().int().positive(),
        email: z.string(),
        total: z.number().int().nonnegative(),
    })),
})]);

// Hex literals keep apostrophes and embedded newlines out of the SQL syntax.
// Treat both files as private. The generated SQL still contains personal data.
const sqlText = (value: string) => `CAST(X'${Buffer.from(value).toString('hex')}' AS TEXT)`;

export function planEmailNormalization(input: unknown) {
    const parsed = exportSchema.safeParse(input);
    if (!parsed.success) throw new Error('Expected one successful Wrangler JSON export of the email query.');
    const rows = parsed.data[0].results;
    const owners = new Map<string, number>();
    const changes: string[] = [];
    for (const { kind, id, email, total } of rows) {
        if (total !== rows.length) throw new Error('Incomplete email export. No updates generated.');
        const normalized = normalizeEmail(email);
        const key = `${kind}:${normalized}`;
        const previous = owners.get(key);
        if (previous !== undefined) {
            throw new Error(`Email conflict in ${kind} for IDs ${previous} and ${id}. Resolve ownership before migration.`);
        }
        owners.set(key, id);
        // 0009 handles ASCII directly. SQLite lower() cannot apply all of
        // JavaScript's Unicode case and whitespace rules.
        if (email !== normalized && /[^\x00-\x7f]/.test(email)) {
            changes.push(`UPDATE "${kind}" SET email=${sqlText(normalized)} WHERE id=${id} AND email=${sqlText(email)};`);
        }
    }
    return { checked: rows.length, changes };
}

function main() {
    const [, , input, output] = process.argv;
    if (!input || !output) throw new Error('Usage: tsx scripts/prepare-email-normalization.ts input.json output.sql');
    let data: unknown;
    try {
        data = JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
        throw new Error('Cannot read the input as a UTF-8 JSON export.');
    }
    const { checked, changes } = planEmailNormalization(data);
    if (changes.length) {
        writeFileSync(output, changes.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
    }
    console.log(`Checked ${checked} addresses. Generated ${changes.length} Unicode updates. ${changes.length ? 'SQL written.' : 'No file written.'}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try { main(); }
    catch (error) {
        console.error(error instanceof Error ? error.message : 'Email preflight failed.');
        process.exitCode = 1;
    }
}
