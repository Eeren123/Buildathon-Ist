import IORedis, { type Redis } from "ioredis";
import { env } from "./env";

/**
 * BullMQ requires `maxRetriesPerRequest: null` on its connections.
 * Separate connections are used for commands, pub/sub subscribers and queues.
 */
export function createRedis(purpose: string): Redis {
  return new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    connectionName: `aci:${purpose}`,
    lazyConnect: false,
  });
}

let shared: Redis | undefined;
export function getRedis(): Redis {
  shared ??= createRedis("shared");
  return shared;
}

export async function closeRedis(): Promise<void> {
  if (shared) {
    await shared.quit().catch(() => undefined);
    shared = undefined;
  }
}
