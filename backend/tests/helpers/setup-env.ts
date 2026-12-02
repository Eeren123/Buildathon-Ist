// Test environment: dedicated database + Redis DB 15. Real provider keys are removed
// unless LIVE_TESTS=1, so tests can never call paid APIs by accident.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://aci:aci@localhost:5432/aci_test?schema=public";
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";
process.env.LOCAL_STORAGE_DIR = process.env.TEST_STORAGE_DIR ?? "./storage-test";
process.env.URL_RESOLVE_DNS = "false";
process.env.FAL_POLL_INTERVAL_MS = "1";
if (process.env.LIVE_TESTS !== "1") {
  delete process.env.WIRO_API_KEY;
  delete process.env.WIRO_API_SECRET;
  delete process.env.SCRAPEDO_TOKEN;
  delete process.env.FAL_KEY;
  delete process.env.S3_BUCKET;
  delete process.env.PUBLIC_BASE_URL;
}
