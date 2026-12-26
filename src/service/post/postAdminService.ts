import bcrypt from 'bcryptjs';
import { Context } from 'hono';
import { bcryptSaltRounds } from '@/common/config/bcryptConfig';
import PostAdminVerificationTemplate from '@/common/Email/template/postAdminVerificationTemplate';
import { validateEmail } from '@/common/validation/email';
import { validatePasswordStrength } from '@/common/validation/password';
import {
    constantTimeEquals,
    generateVerificationToken,
    sha256Hash,
    sendVerificationEmail,
} from '@/common/service/verificationService';
import {
    clearPostAdminAuthCookie,
    generatePostAdminToken,
    setPostAdminAuthCookie,
} from '@/lib/postAdminJwt';
import { reserveChallenge } from '@/common/service/challengeStore';
import { getPrismaClient } from '@/lib/prisma';
import {
    PostAdminLoginRequestPayload,
    PostAdminRegisterRequestPayload,
    PostAdminValidateRequestPayload,
    PublicPostAdmin,
} from '@/model/post/postAdmin';
import { StandardServerResult } from '@/model/util/hono';
import { getFrontendBaseUrl } from '@/common/config/frontend';
import { buildStandardServerResponse, businessStatusCode } from '@/util/hono';

const REGISTRATION_TTL_MS = 30 * 60 * 1000;

interface PostAdminRecord extends PublicPostAdmin {
    password: string;
}

export type PostAdminBindingDecision =
    | 'bind'
    | 'already-bound'
    | 'post-admin-bound-elsewhere'
    | 'user-bound-elsewhere';

export const getPostAdminBindingDecision = (input: {
    userId: number;
    userPostAdminId: number | null;
    postAdminId: number;
    postAdminUserId: number | null;
}): PostAdminBindingDecision => {
    if (input.postAdminUserId !== null && input.postAdminUserId !== input.userId) {
        return 'post-admin-bound-elsewhere';
    }
    if (input.userPostAdminId !== null && input.userPostAdminId !== input.postAdminId) {
        return 'user-bound-elsewhere';
    }
    if (input.postAdminUserId === input.userId) {
        return 'already-bound';
    }
    return 'bind';
};

const hasDatabaseErrorCode = (error: unknown, ...codes: string[]): boolean => {
    return typeof error === 'object' && error !== null && 'code' in error
        && typeof error.code === 'string' && codes.includes(error.code);
};

export const toPublicPostAdmin = (postAdmin: PostAdminRecord): PublicPostAdmin => {
    const { password: _, ...publicPostAdmin } = postAdmin;
    return publicPostAdmin;
};

export const postAdminEmailParser = (
    data: unknown
): StandardServerResult<{ email: string } | null> => {
    if (!data || typeof data !== 'object' || !('email' in data)) {
        return buildStandardServerResponse(
            false,
            'Missing email',
            null,
            'Missing email in request payload',
            businessStatusCode.BAD_REQUEST
        );
    }

    const emailValidation = validateEmail(data.email);
    if (!emailValidation.valid) {
        return buildStandardServerResponse(
            false,
            'Invalid email format',
            null,
            emailValidation.error,
            businessStatusCode.BAD_REQUEST
        );
    }

    return buildStandardServerResponse(
        true,
        'Request payload parsed successfully',
        { email: emailValidation.normalizedEmail! },
        null,
        businessStatusCode.OK
    );
};

export const postAdminRegisterParser = (
    data: unknown
): StandardServerResult<PostAdminRegisterRequestPayload | null> => {
    const emailResult = postAdminEmailParser(data);
    if (!emailResult.success) {
        return buildStandardServerResponse(
            false,
            emailResult.message,
            null,
            emailResult.error,
            emailResult.httpStatus
        );
    }

    if (!data || typeof data !== 'object' || !('password' in data) || typeof data.password !== 'string') {
        return buildStandardServerResponse(
            false,
            'Missing password',
            null,
            'Missing password in request payload',
            businessStatusCode.BAD_REQUEST
        );
    }

    const passwordValidation = validatePasswordStrength(String(data.password));
    if (!passwordValidation.valid) {
        return buildStandardServerResponse(
            false,
            'Password validation failed',
            null,
            passwordValidation.error,
            businessStatusCode.BAD_REQUEST
        );
    }

    return buildStandardServerResponse(
        true,
        'Request payload parsed successfully',
        {
            email: emailResult.data!.email,
            password: String(data.password),
        },
        null,
        businessStatusCode.OK
    );
};

export const postAdminValidationParser = (
    data: unknown
): StandardServerResult<PostAdminValidateRequestPayload | null> => {
    const emailResult = postAdminEmailParser(data);
    if (!emailResult.success) {
        return buildStandardServerResponse(
            false,
            emailResult.message,
            null,
            emailResult.error,
            emailResult.httpStatus
        );
    }

    if (!data || typeof data !== 'object' || !('token' in data) || typeof data.token !== 'string' || !data.token.trim()) {
        return buildStandardServerResponse(
            false,
            'Missing verification token',
            null,
            'Missing verification token in request payload',
            businessStatusCode.BAD_REQUEST
        );
    }

    const token = String(data.token).trim();

    return buildStandardServerResponse(
        true,
        'Request payload parsed successfully',
        {
            email: emailResult.data!.email,
            token,
        },
        null,
        businessStatusCode.OK
    );
};

export const postAdminLoginParser = (
    data: unknown
): StandardServerResult<PostAdminLoginRequestPayload | null> => {
    if (!data || typeof data !== 'object' || !('email' in data) || !('password' in data) || typeof data.password !== 'string' || !data.password) {
        return buildStandardServerResponse(
            false,
            'Missing email or password',
            null,
            'Missing email or password in request payload',
            businessStatusCode.BAD_REQUEST
        );
    }

    const emailValidation = validateEmail(data.email);
    if (!emailValidation.valid) {
        return buildStandardServerResponse(
            false,
            'Invalid email format',
            null,
            emailValidation.error,
            businessStatusCode.BAD_REQUEST
        );
    }

    return buildStandardServerResponse(
        true,
        'Request payload parsed successfully',
        {
            email: emailValidation.normalizedEmail!,
            password: String(data.password),
        },
        null,
        businessStatusCode.OK
    );
};

async function registrationState(db: D1Database, email: string) {
    return db.prepare(`SELECT
        EXISTS(SELECT 1 FROM PostAdmin WHERE email=?) AS registered,
        EXISTS(SELECT 1 FROM PostAdminRegistration WHERE email=? AND expiresAt>?) AS pending`)
        .bind(email, email, Date.now()).first<{ registered: number; pending: number }>();
}

export const checkPostAdminEmailAvailabilityService = async (
    c: Context,
    email: string
): Promise<StandardServerResult<boolean | null>> => {
    const state = await registrationState(c.env.DB, email);
    if (!state) throw new Error('Registration state unavailable');
    const message = state.registered ? 'Email is already registered'
        : state.pending ? 'Registration is pending verification' : 'Email is available';
    return buildStandardServerResponse(true, message, !state.registered && !state.pending, null, businessStatusCode.OK);
};

const registrationConflict = (registered: boolean) => buildStandardServerResponse(
    false, registered ? 'Email is already registered' : 'Registration is pending verification', null,
    registered ? 'Please log in to the existing account' : 'Use the verification link already sent or wait until it expires',
    businessStatusCode.CONFLICT
);

export const initializePostAdminRegistrationService = async (
    c: Context,
    data: PostAdminRegisterRequestPayload
): Promise<StandardServerResult<boolean | null>> => {
    const { email, password } = data;
    const db = c.env.DB as D1Database;
    const state = await registrationState(db, email);
    if (state?.registered || state?.pending) return registrationConflict(Boolean(state.registered));

    const token = generateVerificationToken();
    const tokenHash = await sha256Hash(token);
    const passwordHash = await bcrypt.hash(password, bcryptSaltRounds);
    const now = Date.now();
    // The early check saves hashing work. Only this conditional write can authorize delivery.
    const reserve = db.prepare(`INSERT INTO PostAdminRegistration(email,passwordHash,tokenHash,expiresAt)
        SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM PostAdmin WHERE email=?)
        ON CONFLICT(email) DO UPDATE SET passwordHash=excluded.passwordHash,
            tokenHash=excluded.tokenHash,expiresAt=excluded.expiresAt
        WHERE PostAdminRegistration.expiresAt<=?`)
        .bind(email, passwordHash, tokenHash, now + REGISTRATION_TTL_MS, email, now);
    if (!await reserveChallenge(db, 'PostAdminRegistration', reserve, now)) {
        return registrationConflict(Boolean((await registrationState(db, email))?.registered));
    }

    const link = `${getFrontendBaseUrl(c.env.APP_ENV)}/server/register/username/${encodeURIComponent(email)}/${token}`;
    const mail = await sendVerificationEmail(
        c.env, email, 'Post Administrator Registration Verification', PostAdminVerificationTemplate({ link }),
    );
    if (!mail.success) {
        await db.prepare('DELETE FROM PostAdminRegistration WHERE email=? AND tokenHash=?')
            .bind(email, tokenHash).run();
        return buildStandardServerResponse(false, 'Failed to send verification email', null, null, businessStatusCode.INTERNAL_SERVER_ERROR);
    }
    return buildStandardServerResponse(true, 'Verification email sent successfully', null, null, businessStatusCode.OK);
};

export const validatePostAdminRegistrationService = async (
    c: Context,
    data: PostAdminValidateRequestPayload
): Promise<StandardServerResult<PublicPostAdmin | null>> => {
    const { email, token } = data;
    const db = c.env.DB as D1Database;
    const expired = () => buildStandardServerResponse(
        false, 'Registration session expired or not found', null,
        'Please start the registration process again', businessStatusCode.GONE
    );
    const pending = await db.prepare('SELECT tokenHash FROM PostAdminRegistration WHERE email=? AND expiresAt>?')
        .bind(email, Date.now()).first<{ tokenHash: string }>();
    if (!pending) return expired();
    const tokenHash = await sha256Hash(token);
    if (!constantTimeEquals(pending.tokenHash, tokenHash)) {
        return buildStandardServerResponse(false, 'Invalid verification token', null,
            'The provided token is incorrect', businessStatusCode.BAD_REQUEST);
    }

    // Read the paired password inside the INSERT. Recheck token and expiry in
    // the same transaction as account creation and one-time consumption.
    const now = Date.now();
    const timestamp = new Date(now).toISOString();
    const [created] = await db.batch<Omit<PublicPostAdmin, 'createdAt' | 'updatedAt'>>([
        db.prepare(`INSERT INTO PostAdmin(email,password,createdAt,updatedAt)
            SELECT email,passwordHash,?,? FROM PostAdminRegistration
            WHERE email=? AND tokenHash=? AND expiresAt>?
            ON CONFLICT(email) DO NOTHING
            RETURNING id,email,organization,role,userId`)
            .bind(timestamp, timestamp, email, tokenHash, now),
        db.prepare('DELETE FROM PostAdminRegistration WHERE email=? AND tokenHash=? AND changes()=1')
            .bind(email, tokenHash),
    ]);
    const row = created.results[0];
    if (!row) return (await registrationState(db, email))?.registered ? registrationConflict(true) : expired();
    return buildStandardServerResponse(true, 'Registration successful', {
        ...row, createdAt: new Date(now), updatedAt: new Date(now),
    }, null, businessStatusCode.CREATED);
};

export const postAdminLoginService = async (
    c: Context,
    data: PostAdminLoginRequestPayload
): Promise<StandardServerResult<PublicPostAdmin | null>> => {
    try {
        const { email, password } = data;

        const postAdmin = await getPrismaClient(c.env).postAdmin.findUnique({
            where: { email },
        });

        if (!postAdmin) {
            return buildStandardServerResponse(
                false,
                'Invalid email or password',
                null,
                'The email or password you entered is incorrect',
                businessStatusCode.UNAUTHORIZED
            );
        }

        const passwordValid = await bcrypt.compare(password, postAdmin.password);
        if (!passwordValid) {
            return buildStandardServerResponse(
                false,
                'Invalid email or password',
                null,
                'The email or password you entered is incorrect',
                businessStatusCode.UNAUTHORIZED
            );
        }

        // Generate token and set cookie
        const token = await generatePostAdminToken(c, {
            id: postAdmin.id,
            email: postAdmin.email,
        });
        setPostAdminAuthCookie(c, token);

        return buildStandardServerResponse(
            true,
            'Login successful',
            toPublicPostAdmin(postAdmin as PostAdminRecord),
            null,
            businessStatusCode.OK
        );
    } catch {
        return buildStandardServerResponse(
            false,
            'Failed to login',
            null,
            null,
            businessStatusCode.INTERNAL_SERVER_ERROR
        );
    }
};

export const postAdminLogoutService = async (
    c: Context
): Promise<StandardServerResult<boolean | null>> => {
    try {
        clearPostAdminAuthCookie(c);
        return buildStandardServerResponse(
            true,
            'Logout successful',
            null,
            null,
            businessStatusCode.OK
        );
    } catch {
        return buildStandardServerResponse(
            false,
            'Failed to logout',
            null,
            null,
            businessStatusCode.INTERNAL_SERVER_ERROR
        );
    }
};

export const getCurrentPostAdminService = async (
    c: Context
): Promise<StandardServerResult<PublicPostAdmin | null>> => {
    const postAdminIdentity = c.get('postAdmin');

    try {
        const postAdmin = await getPrismaClient(c.env).postAdmin.findUnique({
            where: { id: postAdminIdentity.id },
        });

        if (!postAdmin) {
            return buildStandardServerResponse(
                false,
                'Post administrator not found',
                null,
                'The authenticated post administrator no longer exists',
                businessStatusCode.NOT_FOUND
            );
        }

        return buildStandardServerResponse(
            true,
            'Post administrator info retrieved successfully',
            toPublicPostAdmin(postAdmin as PostAdminRecord),
            null,
            businessStatusCode.OK
        );
    } catch {
        return buildStandardServerResponse(
            false,
            'Failed to get post administrator info',
            null,
            null,
            businessStatusCode.INTERNAL_SERVER_ERROR
        );
    }
};

export const bindCurrentUserService = async (
    c: Context
): Promise<StandardServerResult<PublicPostAdmin | null>> => {
    const userIdentity = c.get('user');
    const postAdminIdentity = c.get('postAdmin');

    try {
        const [user, postAdmin] = await Promise.all([
            getPrismaClient(c.env).user.findUnique({
                where: { username: userIdentity.username },
                include: { postAdmin: { select: { id: true } } },
            }),
            getPrismaClient(c.env).postAdmin.findUnique({
                where: { id: postAdminIdentity.id },
            }),
        ]);

        if (!user || !postAdmin) {
            return buildStandardServerResponse(
                false,
                'User or Post administrator was not found',
                null,
                'One of the authenticated identities no longer exists',
                businessStatusCode.NOT_FOUND
            );
        }

        const bindingDecision = getPostAdminBindingDecision({
            userId: user.id,
            userPostAdminId: user.postAdmin?.id ?? null,
            postAdminId: postAdmin.id,
            postAdminUserId: postAdmin.userId,
        });

        if (bindingDecision === 'post-admin-bound-elsewhere') {
            return buildStandardServerResponse(
                false,
                'Post administrator is already bound to another user',
                null,
                'Remove the existing binding first',
                businessStatusCode.CONFLICT
            );
        }

        if (bindingDecision === 'user-bound-elsewhere') {
            return buildStandardServerResponse(
                false,
                'User is already bound to another Post administrator',
                null,
                'Remove the existing binding first',
                businessStatusCode.CONFLICT
            );
        }

        if (bindingDecision === 'already-bound') {
            return buildStandardServerResponse(
                true,
                'User and Post administrator are already bound',
                toPublicPostAdmin(postAdmin as PostAdminRecord),
                null,
                businessStatusCode.OK
            );
        }

        const updatedPostAdmin = await getPrismaClient(c.env).postAdmin.update({
            where: { id: postAdmin.id, AND: { userId: null } },
            data: { userId: user.id },
        });

        return buildStandardServerResponse(
            true,
            'User and Post administrator bound successfully',
            toPublicPostAdmin(updatedPostAdmin as PostAdminRecord),
            null,
            businessStatusCode.OK
        );
    } catch (error) {
        if (hasDatabaseErrorCode(error, 'P2002', 'P2025')) {
            return buildStandardServerResponse(
                false, 'The account binding changed', null,
                'Refresh both accounts before retrying', businessStatusCode.CONFLICT
            );
        }
        return buildStandardServerResponse(
            false,
            'Failed to bind user and Post administrator',
            null,
            null,
            businessStatusCode.INTERNAL_SERVER_ERROR
        );
    }
};

export const unbindCurrentUserService = async (
    c: Context
): Promise<StandardServerResult<PublicPostAdmin | null>> => {
    const userIdentity = c.get('user');
    const postAdminIdentity = c.get('postAdmin');

    try {
        const [user, postAdmin] = await Promise.all([
            getPrismaClient(c.env).user.findUnique({
                where: { username: userIdentity.username },
                select: { id: true },
            }),
            getPrismaClient(c.env).postAdmin.findUnique({
                where: { id: postAdminIdentity.id },
            }),
        ]);

        if (!user || !postAdmin) {
            return buildStandardServerResponse(
                false,
                'User or Post administrator was not found',
                null,
                'One of the authenticated identities no longer exists',
                businessStatusCode.NOT_FOUND
            );
        }

        if (postAdmin.userId !== user.id) {
            return buildStandardServerResponse(
                false,
                'The active identities are not bound to each other',
                null,
                'No matching binding exists',
                businessStatusCode.CONFLICT
            );
        }

        const updatedPostAdmin = await getPrismaClient(c.env).postAdmin.update({
            where: { id: postAdmin.id, userId: user.id },
            data: { userId: null },
        });

        return buildStandardServerResponse(
            true,
            'User and Post administrator unbound successfully',
            toPublicPostAdmin(updatedPostAdmin as PostAdminRecord),
            null,
            businessStatusCode.OK
        );
    } catch (error) {
        if (hasDatabaseErrorCode(error, 'P2002', 'P2025')) {
            return buildStandardServerResponse(
                false, 'The account binding changed', null,
                'Refresh both accounts before retrying', businessStatusCode.CONFLICT
            );
        }
        return buildStandardServerResponse(
            false,
            'Failed to unbind user and Post administrator',
            null,
            null,
            businessStatusCode.INTERNAL_SERVER_ERROR
        );
    }
};
