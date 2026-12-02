// Test environment: dedicated database + Redis DB 15. Real provider keys are removed
// unless LIVE_TESTS=1, so tests can never call paid APIs by accident.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://aci:aci@localhost:5432/aci_test?schema=public";
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";
process.env.LOCAL_STORAGE_DIR = process.env.TEST_STORAGE_DIR ?? "./storage-test";
process.env.URL_RESOLVE_DNS = "false";
process.env.FAL_POLL_INTERVAL_MS = "1";
if (process.env.LIVE_TESTS !== "1") {
  // Set to empty (not delete): dotenv never overrides existing variables, so .env keys cannot leak back in.
  for (const k of ["WIRO_API_KEY", "WIRO_API_SECRET", "SCRAPEDO_TOKEN", "FAL_KEY", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "PUBLIC_BASE_URL"]) {
    process.env[k] = "";
  }
}
