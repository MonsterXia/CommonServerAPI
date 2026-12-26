import { requestLogging } from "@/middleware/requestLogging";
import { prettyJSON } from "hono/pretty-json";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { cors } from 'hono/cors'
import { csrf } from 'hono/csrf'
import { getCORSAllowedOrigin, isAllowedOrigin, type AppEnvironment } from "@/common/config/origin";
import { createApiRouter } from "@/router/router";

export type Bindings = {
	// Basic workflow binding
	COMMON_SERVER_API: Workflow;

	// bindings
	DB: D1Database;
	KV: KVNamespace;
	OBS: R2Bucket;

	// environment variables
	API_KEY: string;
	PUBLIC_ACCESS_KEY: string;
	JWT_SECRET: string;
	RESEND_API_KEY: string;
	APP_ENV: AppEnvironment;
};

export class CommonServerAPI extends WorkflowEntrypoint<Bindings> {
	async run(_event: WorkflowEvent<unknown>, step: WorkflowStep) {
		await step.do('initial step', async () => {
			console.log('Executing initial step');
			return { status: 'completed' };
		});
	}
}

const app = createApiRouter(
	prettyJSON(),
	requestLogging,
	cors({
		origin: (origin, c) => getCORSAllowedOrigin(origin, c.env.APP_ENV),
		allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
		allowHeaders: ['Content-Type', 'Authorization', 'All'],
		credentials: true,
		maxAge: 600,
	}),
	async (c, next) => {
		if (c.req.method === 'POST' && c.req.path === '/user/logout') {
			await next();
			return
		}
		return csrf({
			origin: (origin, c) => isAllowedOrigin(origin, c.env.APP_ENV),
		})(c, next)
	}
);

export default app;
