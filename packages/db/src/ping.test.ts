import { expect, it } from 'vitest';
import { pingDatabase, PrismaClient, prismaOptions } from './index';

it('says why when no database is listening', async () => {
  const prisma = new PrismaClient(prismaOptions('postgresql://nobody@127.0.0.1:1/none'));
  await expect(pingDatabase(prisma)).rejects.toThrow('Cannot reach Postgres: DatabaseNotReachable');
});
