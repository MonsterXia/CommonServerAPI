import type { MiddlewareHandler } from 'hono';
import type { Bindings } from '@/index';
import { healthRoute } from '@/openapi/routes';
import { installDocumentation } from '@/openapi/document';
import { createNewRouter } from '@/router/routerfactory';
import gameRouter from './game/game';
import postRouter from './post/post';
import userRouter from './user/user';
import { requestBodyLimit } from '@/middleware/requestBodyLimit';

export function createApiRouter(...middleware: MiddlewareHandler<{ Bindings: Bindings }>[]) {
    const router = createNewRouter();

    // Apply the policy before CSRF, size, identity and OpenAPI checks can return early.
    for (const path of ['/game/hypergryph/account/overview', '/game/hypergryph/account/check-in']) {
        router.use(path, async (c, next) => {
            c.header('Cache-Control', 'private, no-store');
            await next();
        });
    }

    router.use('*', ...middleware, requestBodyLimit);

    router.route('/user', userRouter);
    router.route('/game', gameRouter);
    router.route('/post', postRouter);

    router.openapi(healthRoute, c => c.json({ message: 'Common Server API is running.' }, 200));
    installDocumentation(router);
    return router;
}

// Tools and contract tests use the same routing without the Worker HTTP stack.
export default /* @__PURE__ */ createApiRouter();
