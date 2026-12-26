import { PrismaClient } from '@/generated/prisma';
import { PrismaD1 } from '@prisma/adapter-d1';

// A running isolate may serve several binding revisions. Share only a client's own DB.
const clients = new WeakMap<D1Database, PrismaClient>();

export function getPrismaClient({ DB }: { DB: D1Database }) {
    let client = clients.get(DB);
    if (!client) {
        client = new PrismaClient({ adapter: new PrismaD1(DB) });
        clients.set(DB, client);
    }
    return client;
}
