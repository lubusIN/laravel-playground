import { describe, it, expect, vi } from "vitest";
import { executeAutoLoginSession } from "./projectSetupOrchestrator";

describe("executeAutoLoginSession & Session Cookie Integration", () => {
  it("authenticates configured user via SessionGuard, generates encrypted cookie with CookieValuePrefix, and primes runtime cookie store", async () => {
    let capturedPhpSnippet = "";
    const mockSetSessionCookie = vi.fn().mockResolvedValue(undefined);

    const mockApi: any = {
      runPhp: vi.fn().mockImplementation((args: string[]) => {
        capturedPhpSnippet = args[1] || "";
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({
            success: true,
            cookieName: "gymie-session",
            sessionId: "test_session_id_40_chars_long_12345",
            cookieValue: "eyJpdiI6IkFBQUFBQUFBQUFBQUFBQUEiLCJ2YWx1ZSI6ImVuY3J5cHRlZGNvb2tpZSIsIm1hYyI6ImFiY2QifQ==",
            userId: 1,
            email: "test@example.com",
          }),
          stderr: "",
        });
      }),
      setSessionCookie: mockSetSessionCookie,
    };

    const loginConfig = {
      guard: "web",
      user: {
        email: "test@example.com",
      },
    };

    const result = await executeAutoLoginSession(mockApi, loginConfig);

    expect(result.success).toBe(true);
    expect(result.cookieName).toBe("gymie-session");
    expect(result.sessionId).toBe("test_session_id_40_chars_long_12345");
    expect(result.cookieValue).toContain("eyJpdiI");

    // Verify PHP snippet implementation details
    expect(capturedPhpSnippet).toContain("$guard = 'web'");
    expect(capturedPhpSnippet).toContain("$email = 'test@example.com'");
    expect(capturedPhpSnippet).toContain("$guardInstance->setUser($user)");
    expect(capturedPhpSnippet).toContain("$guardInstance->login($user)");
    expect(capturedPhpSnippet).toContain("password_hash_");
    expect(capturedPhpSnippet).toContain("$session->save()");
    expect(capturedPhpSnippet).toContain("CookieValuePrefix::create");
    expect(capturedPhpSnippet).toContain("$encrypter->encrypt");

    // Verify runtime cookie store was primed with the encrypted cookie
    expect(mockSetSessionCookie).toHaveBeenCalledWith(
      "gymie-session",
      "eyJpdiI6IkFBQUFBQUFBQUFBQUFBQUEiLCJ2YWx1ZSI6ImVuY3J5cHRlZGNvb2tpZSIsIm1hYyI6ImFiY2QifQ=="
    );
  });

  it("handles user by id when email is not configured", async () => {
    let capturedPhpSnippet = "";
    const mockApi: any = {
      runPhp: vi.fn().mockImplementation((args: string[]) => {
        capturedPhpSnippet = args[1] || "";
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({
            success: true,
            cookieName: "laravel_session",
            sessionId: "sess_42",
            cookieValue: "enc_val_42",
            userId: 42,
            email: "admin@example.com",
          }),
          stderr: "",
        });
      }),
    };

    const loginConfig = {
      guard: "admin",
      user: {
        id: 42,
      },
    };

    const result = await executeAutoLoginSession(mockApi, loginConfig);

    expect(result.success).toBe(true);
    expect(result.userId).toBe(42);
    expect(capturedPhpSnippet).toContain("$guard = 'admin'");
    expect(capturedPhpSnippet).toContain("$userId = '42'");
    expect(capturedPhpSnippet).toContain("$userModel::find($userId)");
  });

  it("returns error gracefully when user is not found in database", async () => {
    const mockApi: any = {
      runPhp: vi.fn().mockResolvedValue({
        exitCode: 0,
        stdout: JSON.stringify({
          success: false,
          error: "User not found for auto-login (email: nonexistent@example.com)",
        }),
        stderr: "",
      }),
    };

    const result = await executeAutoLoginSession(mockApi, {
      guard: "web",
      user: { email: "nonexistent@example.com" },
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("User not found");
  });

  it("handles malformed output from PHP runtime gracefully", async () => {
    const mockApi: any = {
      runPhp: vi.fn().mockResolvedValue({
        exitCode: 1,
        stdout: "Fatal error: Class 'App\\Models\\User' not found",
        stderr: "",
      }),
    };

    const result = await executeAutoLoginSession(mockApi, {
      guard: "web",
      user: { email: "test@example.com" },
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe("Invalid auto-login output from PHP");
  });
});

