import { OpenAPIHono } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { Bindings } from '@/index';
import { buildErrorContextJson } from '@/util/hono';

const publicRequestErrors: Partial<Record<number, string>> = {
    400: 'Invalid JSON',
    401: 'Unauthorized',
    403: 'Forbidden',
    413: 'Request body too large',
    415: 'Unsupported Media Type',
};

export function handleRouteError(
    error: Error,
    c: Context,
    message = 'Service unavailable',
    status: 500 | 503 = 500,
) {
    if (error instanceof HTTPException && error.status < 500) {
        return buildErrorContextJson(
            c,
            publicRequestErrors[error.status] ?? 'Request failed',
            null,
            error.status,
        );
    }
    return buildErrorContextJson(c, message, null, status);
}

export const createNewRouter = () => {
    const app = new OpenAPIHono<{ Bindings: Bindings }>({
        defaultHook: (result, c) => {
            if (!result.success) {
                // Issue paths and messages describe the contract, never echo submitted secrets.
                return buildErrorContextJson(
                    c,
                    'Invalid request',
                    result.error.issues
                        .slice(0, 5)
                        .map((issue) => issue.code === 'unrecognized_keys'
                            ? 'Unexpected request field'
                            : `${issue.path.join('.') || 'body'}: ${issue.message}`.slice(0, 200))
                        .join('; '),
                    400,
                );
            }
        },
    });
    app.onError((error, c) => handleRouteError(error, c));
    return app;
};
