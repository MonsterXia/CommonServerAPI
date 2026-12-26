type ChallengeTable = 'RegistrationChallenge' | 'PasswordResetChallenge' | 'PostAdminRegistration';

// Expiry checks still apply on every read and write. This bounded, indexed sweep
// also removes abandoned rows without a separate scheduled Worker.
export async function reserveChallenge(
    db: D1Database,
    table: ChallengeTable,
    statement: D1PreparedStatement,
    now: number,
): Promise<boolean> {
    const [reservation] = await db.batch([
        statement,
        db.prepare(`DELETE FROM "${table}" WHERE rowid IN (
            SELECT rowid FROM "${table}" WHERE expiresAt<=? ORDER BY expiresAt LIMIT 32
        )`).bind(now),
    ]);
    return reservation.meta.changes > 0;
}
