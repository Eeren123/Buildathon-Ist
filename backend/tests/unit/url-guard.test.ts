import { describe, expect, it } from "vitest";
import { assertSafePublicUrl, isPrivateIp } from "../../src/utils/url-guard";

const publicResolver = async () => [{ address: "93.184.216.34" }];

describe("isPrivateIp", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "224.0.0.1"])(
    "%s is private",
    (ip) => expect(isPrivateIp(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "93.184.216.34", "2606:4700::1111"])("%s is public", (ip) => expect(isPrivateIp(ip)).toBe(false));
});

describe("assertSafePublicUrl", () => {
  it("accepts public https product URLs", async () => {
    const u = await assertSafePublicUrl("https://www.trendyol.com/x/p-123#reviews", { resolver: publicResolver });
    expect(u.toString()).toBe("https://www.trendyol.com/x/p-123");
  });
  it.each([
    "ftp://example.com/file",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "not a url",
  ])("rejects invalid scheme/format %s", async (u) => {
    await expect(assertSafePublicUrl(u, { resolver: publicResolver })).rejects.toMatchObject({ code: "INVALID_URL" });
  });
  it.each([
    "http://localhost:3000/admin",
    "http://127.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://10.0.0.5/",
    "http://printer.local/",
    "http://user:pass@example.com/",
    "http://example.com:6379/",
    "http://intranet/",
  ])("rejects internal target %s", async (u) => {
    await expect(assertSafePublicUrl(u, { resolver: publicResolver })).rejects.toMatchObject({ code: expect.stringMatching(/URL_NOT_ALLOWED|INVALID_URL/) });
  });
  it("rejects hosts that resolve to private IPs (DNS rebinding style)", async () => {
    await expect(
      assertSafePublicUrl("https://evil.example.com/", { resolver: async () => [{ address: "10.0.0.1" }] }),
    ).rejects.toMatchObject({ code: "URL_NOT_ALLOWED" });
  });
  it("applies deny and allow lists", async () => {
    await expect(assertSafePublicUrl("https://shop.bad.com/p", { denylist: ["bad.com"], resolver: publicResolver })).rejects.toMatchObject({ code: "URL_NOT_ALLOWED" });
    await expect(assertSafePublicUrl("https://other.com/p", { allowlist: ["good.com"], resolver: publicResolver })).rejects.toMatchObject({ code: "URL_NOT_ALLOWED" });
    await expect(assertSafePublicUrl("https://www.good.com/p", { allowlist: ["good.com"], resolver: publicResolver })).resolves.toBeInstanceOf(URL);
  });
});
