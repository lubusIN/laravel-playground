import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E || process.env.PLAYGROUND_E2E_DEDICATED === "1", "Requires the standard PHP-WASM workspace.");

test.describe("Interactive Artisan Commands in Laravel Playground", () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/");
    await page.getByText("New Project", { exact: true }).click();
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
    await expect(page.frameLocator('iframe[title="preview"]').getByRole("heading", { name: "Let's get started" }))
      .toBeVisible({ timeout: 45_000 });
  });

  test("runs non-interactive commands without regressions", async ({ page }) => {
    const res = await page.evaluate(async () => {
      return await (window as any).__lpApi.runArtisan(["route:list"]);
    });
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("GET");
  });

  test("handles sequential interactive questions (make:model)", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const prompts: any[] = [];
      const handler = async (e: any) => {
        const p = e.detail;
        prompts.push(p);
        if (prompts.length === 1) {
          await (window as any).__lpApi.submitTerminalInput(p.id, "Article");
        } else if (prompts.length === 2) {
          await (window as any).__lpApi.submitTerminalInput(p.id, "");
        }
      };

      window.addEventListener("lp:terminal-prompt", handler);
      const res = await (window as any).__lpApi.runArtisan(["make:model"]);
      window.removeEventListener("lp:terminal-prompt", handler);

      let created = false;
      try {
        const content = await (window as any).__lpApi.readText("/workspace/app/Models/Article.php");
        created = content.includes("class Article extends Model");
      } catch {
        created = false;
      }

      return {
        exitCode: res.exitCode,
        stdout: res.stdout,
        promptsCount: prompts.length,
        created,
      };
    });

    expect(result.exitCode).toBe(0);
    expect(result.promptsCount).toBe(2);
    expect(result.created).toBe(true);
    expect(result.stdout).toContain("Model [app/Models/Article.php] created successfully.");
  });

  test("validates required input and allows retry", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const prompts: any[] = [];
      let count = 0;
      const handler = async (e: any) => {
        const p = e.detail;
        prompts.push(p);
        count++;
        if (count === 1) {
          // Send empty string to trigger required validation
          await (window as any).__lpApi.submitTerminalInput(p.id, "");
        } else if (count === 2) {
          // Send valid name
          await (window as any).__lpApi.submitTerminalInput(p.id, "Comment");
        } else {
          // Extra components prompt
          await (window as any).__lpApi.submitTerminalInput(p.id, "");
        }
      };

      window.addEventListener("lp:terminal-prompt", handler);
      const res = await (window as any).__lpApi.runArtisan(["make:model"]);
      window.removeEventListener("lp:terminal-prompt", handler);

      let created = false;
      try {
        const content = await (window as any).__lpApi.readText("/workspace/app/Models/Comment.php");
        created = content.includes("class Comment extends Model");
      } catch {
        created = false;
      }

      return {
        exitCode: res.exitCode,
        promptsCount: prompts.length,
        hadValidationError: prompts.some((p) => p.error === "The name is required." || (p.bufferedOutput && p.bufferedOutput.includes("ERROR"))),
        created,
      };
    });

    expect(result.exitCode).toBe(0);
    expect(result.hadValidationError).toBe(true);
    expect(result.created).toBe(true);
    expect(result.promptsCount).toBe(3);
  });

  test("cancels interactive prompt cleanly when requested", async ({ page }) => {
    const result = await page.evaluate(async () => {
      let cancelled = false;
      const handler = async (e: any) => {
        const p = e.detail;
        cancelled = true;
        await (window as any).__lpApi.cancelTerminalInput(p.id);
      };

      window.addEventListener("lp:terminal-prompt", handler);
      const res = await (window as any).__lpApi.runArtisan(["make:model"]);
      window.removeEventListener("lp:terminal-prompt", handler);

      return {
        exitCode: res.exitCode,
        cancelled,
        stderr: res.stderr,
      };
    });

    expect(result.cancelled).toBe(true);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Command cancelled by user");
  });

  test("handles all prompt types: text, password masked, select, confirm", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const prompts: any[] = [];
      const handler = async (e: any) => {
        const p = e.detail;
        prompts.push(p);
        const label = (p.label || "").toLowerCase();
        if (p.type === "password" || p.hidden || label.includes("password")) {
          await (window as any).__lpApi.submitTerminalInput(p.id, "mypassword123");
        } else if (p.type === "confirm" || label.includes("confirm")) {
          await (window as any).__lpApi.submitTerminalInput(p.id, "yes");
        } else if (p.type === "select" || label.includes("panel")) {
          await (window as any).__lpApi.submitTerminalInput(p.id, "admin");
        } else if (label.includes("email")) {
          await (window as any).__lpApi.submitTerminalInput(p.id, "e2e@example.com");
        } else {
          await (window as any).__lpApi.submitTerminalInput(p.id, "E2E User");
        }
      };

      window.addEventListener("lp:terminal-prompt", handler);
      const res = await (window as any).__lpApi.runArtisan([
        "tinker",
        "--execute",
        `
        $name = \\Laravel\\Prompts\\text('Name:');
        $email = \\Laravel\\Prompts\\text('Email:');
        $pass = \\Laravel\\Prompts\\password('Password:');
        $panel = \\Laravel\\Prompts\\select('Panel:', ['admin' => 'Admin Panel', 'app' => 'App Panel']);
        $conf = \\Laravel\\Prompts\\confirm('Confirm save?');
        echo "COMPLETED: name=$name, email=$email, pass=$pass, panel=$panel, conf=" . ($conf ? 'yes' : 'no') . "\\n";
        `,
      ]);
      window.removeEventListener("lp:terminal-prompt", handler);

      return {
        exitCode: res.exitCode,
        stdout: res.stdout,
        promptsCount: prompts.length,
        passwordPromptHidden: prompts.some((p) => p.hidden || p.type === "password"),
      };
    });

    expect(result.exitCode).toBe(0);
    expect(result.promptsCount).toBe(5);
    expect(result.passwordPromptHidden).toBe(true);
    expect(result.stdout).toContain("COMPLETED: name=E2E User, email=e2e@example.com, pass=mypassword123, panel=admin, conf=yes");
  });
});
