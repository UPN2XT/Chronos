import { afterEach, describe, expect, it, vi } from "vitest";
import { assertProductionConfig, hasEmailDomain, trustedProxyHops } from "./config.js";

const valid = {
  NODE_ENV: "production",
  MONGODB_URI: "mongodb://db:27017/chronos?replicaSet=rs0",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://chronos.test",
  WEB_ORIGIN: "https://chronos.test",
  SMTP_HOST: "smtp.test",
  SMTP_FROM: "Chronos <no-reply@chronos.test>",
};

afterEach(() => vi.unstubAllEnvs());

describe("production configuration", () => {
  it("accepts a complete configuration and ignores development", () => {
    expect(() => assertProductionConfig(valid)).not.toThrow();
    expect(() => assertProductionConfig({ NODE_ENV: "development" })).not.toThrow();
  });

  it("names every missing or unsafe value at once", () => {
    const attempt = () =>
      assertProductionConfig({
        NODE_ENV: "production",
        BETTER_AUTH_SECRET: "replace-this-with-a-random-secret-of-at-least-32-characters",
        WEB_ORIGIN: "chronos",
      });
    for (const message of [/MONGODB_URI/, /example BETTER_AUTH_SECRET/, /WEB_ORIGIN/, /SMTP_HOST/])
      expect(attempt).toThrow(message);
  });

  it("trusts no proxy unless a valid hop count is set", () => {
    expect(trustedProxyHops({})).toBe(0);
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: "1" })).toBe(1);
    expect(() => trustedProxyHops({ TRUST_PROXY_HOPS: "true" })).toThrow(/whole number/);
  });
});

describe("university email domain", () => {
  it("separates staff from students and rejects look-alike domains", () => {
    vi.stubEnv("UNIVERSITY_EMAIL_DOMAIN", "uni.test");
    expect(hasEmailDomain("Advisor@uni.test", "staff")).toBe(true);
    expect(hasEmailDomain("a@student.uni.test", "student")).toBe(true);
    expect(hasEmailDomain("a@student.uni.test", "staff")).toBe(false);
    expect(hasEmailDomain("a@evil-uni.test", "staff")).toBe(false);
    expect(hasEmailDomain("a@uni.test@evil.test", "staff")).toBe(false);
  });
});
