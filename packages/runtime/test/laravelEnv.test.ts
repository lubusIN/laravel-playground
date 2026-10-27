import { describe, expect, it } from "vitest";
import { buildDefaultEnv } from "../src/laravelEnv";

describe("buildDefaultEnv", () => {
  it("includes APP_URL and sqlite DB_DATABASE", () => {
    const env = buildDefaultEnv("https://example.test");
    expect(env).toContain("APP_URL=https://example.test/preview");
    expect(env).toContain("DB_CONNECTION=sqlite");
    expect(env).toContain("DB_DATABASE=/workspace/database/database.sqlite");
    expect(env).toContain("APP_KEY=base64:");
  });
});

