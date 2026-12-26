import EmailManager from '@/common/Email/emailManager';
import type { Bindings } from '@/index';

export const getEmailManager = (env: Pick<Bindings, 'DB' | 'RESEND_API_KEY'>) =>
    new EmailManager(env.RESEND_API_KEY, env.DB);
