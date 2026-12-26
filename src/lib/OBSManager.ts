import OBSManager from '@/common/OBS/OBSManager';
import type { Bindings } from '@/index';

export const getOBSManager = (env: Pick<Bindings, 'OBS'>) => new OBSManager(env);
