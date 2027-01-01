import type { Db } from './client.ts';

export type Tx = Awaited<ReturnType<Db['transaction']>>;

/** Runs fn inside a write transaction: commit on success, rollback on error, always close. */
export async function withTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.transaction('write');
  try {
    const result = await fn(tx);
    await tx.commit();
    return result;
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}
