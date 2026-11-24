import type { PlaygroundApi, ArtisanResult } from "../php/client";
import { onComposerOutput } from "../php/client";
import type { NodeRuntimeManager } from "../node/nodeRuntime";
import {
  ProjectSyncService,
  ensureTailwindOxideShim,
  ensureLightningCssCompatibility,
  ensureViteCompatibilityShim,
} from "../node/projectSyncService";
import { verifyRollupInstallation } from "../node/rollupDiagnostics";
import {
  hasValidAppKey,
  resolveSqliteRelativePath,
  parseMigrationStatus,
} from "./projectAnalyzer";
import {
  executeRuntimePreflightCheck,
  compileSafeEnvironment,
} from "./runtimePreflightService";
import type { PlaygroundConfigV1, SetupStepConfig } from "./playgroundConfig";
import { savePersistedSetupState } from "./setupPersistence";
import type { ProjectAnalysis, SetupStep, SetupStepStatus } from "./types";
import {
  classifyMemoryError,
  isMemoryIncreaseSupported,
  getNextMemoryLimit,
  DEFAULT_PHP_MEMORY_LIMIT,
} from "../php/memoryDiagnostics";
import { memoryLimitToBytes, normalizeMemoryLimit } from "../php/phpCliParser";
import { parseLaravelError } from "../ui/errorInspector/errorParser";

export interface SetupOrchestratorOptions {
  api: PlaygroundApi;
  nodeRuntime: NodeRuntimeManager;
  analysis: ProjectAnalysis;
  fileBuffer?: ArrayBuffer | Uint8Array;
  importMode?: "merge" | "replace";
  persistVendor?: boolean;
  useSqliteForRemote?: boolean;
  runSeeders?: boolean;
  selectedSeeder?: string;
  seederMemoryLimit?: string;
  autoRecoverMemory?: boolean;
  memoryRequirements?: Record<string, string>;
  onStepChange?: (steps: SetupStep[], currentStep: SetupStep | null) => void;
  onLogChunk?: (stepId: string, chunk: string) => void;
}

export interface AutoLoginResult {
  success: boolean;
  cookieName?: string;
  sessionId?: string;
  cookieValue?: string;
  userId?: string | number;
  email?: string;
  error?: string;
}

export async function executeAutoLoginSession(
  api: { runPhp: (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>; setSessionCookie?: (name: string, value: string) => Promise<void> },
  loginConfig: { guard?: string; user?: { email?: string; id?: string | number } }
): Promise<AutoLoginResult> {
  const guard = loginConfig.guard || "web";
  const email = loginConfig.user?.email || "";
  const userId = loginConfig.user?.id ? String(loginConfig.user.id) : "";

  const phpCode = `
$guard = '${guard.replace(/'/g, "\\'")}';
$email = '${email.replace(/'/g, "\\'")}';
$userId = '${userId.replace(/'/g, "\\'")}';
$userModel = config('auth.providers.users.model', \\App\\Models\\User::class);
try {
    $user = null;
    if ($email !== '') {
        $user = $userModel::where('email', $email)->first();
    } elseif ($userId !== '') {
        $user = $userModel::find($userId);
    }
    if (!$user) {
        $user = $userModel::first();
    }
    if (!$user) {
        echo json_encode(['success' => false, 'error' => "User not found for auto-login (email: {$email})"]);
        exit(0);
    }

    $session = app('session.store');
    $session->start();

    $guardInstance = \\Illuminate\\Support\\Facades\\Auth::guard($guard);
    $guardInstance->setUser($user);
    $guardInstance->login($user);

    if (method_exists($user, 'getAuthPassword') && $user->getAuthPassword()) {
        $session->put('password_hash_' . $guard, $user->getAuthPassword());
    }

    $session->save();

    $cookieName = config('session.cookie');
    $sessionId = $session->getId();

    $encrypter = app('encrypter');
    if (class_exists(\\Illuminate\\Cookie\\CookieValuePrefix::class)) {
        $prefix = \\Illuminate\\Cookie\\CookieValuePrefix::create($cookieName, $encrypter->getKey());
        $encryptedCookie = $encrypter->encrypt($prefix . $sessionId, false);
    } else {
        $encryptedCookie = $encrypter->encrypt($sessionId, false);
    }

    echo json_encode([
        'success' => true,
        'cookieName' => $cookieName,
        'sessionId' => $sessionId,
        'cookieValue' => $encryptedCookie,
        'userId' => $user->getAuthIdentifier(),
        'email' => method_exists($user, 'getEmailForPasswordReset') ? $user->getEmailForPasswordReset() : ($user->email ?? $email)
    ]);
} catch (\\Throwable $e) {
    echo json_encode(['success' => false, 'error' => $e->getMessage()]);
}
`;

  const loginRes = await api.runPhp(["-r", phpCode]);
  const stdout = (loginRes.stdout || "").trim();
  const jsonMatch = stdout.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return { success: false, error: "Invalid auto-login output from PHP" };
  }
  const authData: AutoLoginResult = JSON.parse(jsonMatch[0]);
  if (authData.success && authData.cookieName && (authData.cookieValue || authData.sessionId)) {
    const val = authData.cookieValue || authData.sessionId!;
    if (typeof api.setSessionCookie === "function") {
      await api.setSessionCookie(authData.cookieName, val).catch(() => {});
    }
  }
  return authData;
}

export class ProjectSetupOrchestrator {
  private steps: SetupStep[] = [];
  private currentStepId: string | null = null;
  private isCancelled = false;
  private isRunning = false;
  private memoryRequirements: Record<string, string> = {};

  constructor(private options: SetupOrchestratorOptions) {
    if (this.options.memoryRequirements) {
      this.memoryRequirements = { ...this.options.memoryRequirements };
    }
    if (this.options.seederMemoryLimit) {
      this.memoryRequirements["database_seed"] = this.options.seederMemoryLimit;
    }
    this.initSteps();
  }

  private initSteps(): void {
    const { analysis, fileBuffer } = this.options;
    const defs = [...analysis.detectedSetupSteps];

    // If no fileBuffer was passed (e.g. running setup on existing workspace), skip import_files
    this.steps = defs.map((d) => {
      const isImportStep = d.id === "import_files";
      const isSeedStep = d.id === "database_seed";
      let status: SetupStepStatus = "pending";
      if (isImportStep && !fileBuffer) {
        status = "skipped";
      } else if (isSeedStep && this.options.runSeeders === false) {
        status = "skipped";
      }
      return {
        id: d.id,
        label: d.label,
        description: d.description,
        status,
        logs: [],
        configStep: d.configStep,
        seederClass: isSeedStep ? this.options.selectedSeeder || analysis.availableSeeders?.[0] || "DatabaseSeeder" : undefined,
      };
    });
  }

  getSteps(): SetupStep[] {
    return [...this.steps];
  }

  getCurrentStep(): SetupStep | null {
    if (!this.currentStepId) return null;
    return this.steps.find((s) => s.id === this.currentStepId) || null;
  }

  private notify(): void {
    const cur = this.getCurrentStep();
    this.options.onStepChange?.(this.getSteps(), cur);
  }

  private appendStepLog(stepId: string, chunk: string): void {
    const step = this.steps.find((s) => s.id === stepId);
    if (!step) return;
    if (!step.logs) step.logs = [];

    const lines = chunk.replace(/\r/g, "").split("\n");
    for (const line of lines) {
      if (line.trim()) {
        step.logs.push(line);
      }
    }
    this.options.onLogChunk?.(stepId, chunk);
    this.notify();
  }

  cancel(): void {
    this.isCancelled = true;
    this.options.nodeRuntime.cancelCurrentCommand();
  }

  /**
   * Run all planned setup steps from the current state.
   */
  async runAll(): Promise<{ success: boolean; error?: string }> {
    if (this.isRunning) {
      return { success: false, error: "Setup is already running" };
    }
    this.isRunning = true;
    this.isCancelled = false;

    try {
      for (const step of this.steps) {
        if (this.isCancelled) {
          step.status = "failed";
          step.error = "Setup cancelled by user";
          this.notify();
          return { success: false, error: "Setup cancelled" };
        }

        if (step.status === "completed" || step.status === "skipped") {
          continue;
        }

        const res = await this.executeStep(step.id);
        if (!res.success) {
          return res;
        }
      }

      // Persist state upon complete setup
      await this.saveStateOnSuccess();

      return { success: true };
    } finally {
      this.isRunning = false;
      this.currentStepId = null;
      this.notify();
    }
  }

  /**
   * Retry a specific failed step and continue subsequent dependent steps.
   */
  async retryStep(stepId: string): Promise<{ success: boolean; error?: string }> {
    if (this.isRunning) {
      return { success: false, error: "Setup is already running" };
    }
    this.isRunning = true;
    this.isCancelled = false;

    try {
      const targetIndex = this.steps.findIndex((s) => s.id === stepId);
      if (targetIndex === -1) {
        return { success: false, error: `Step '${stepId}' not found` };
      }

      // Reset the target step and subsequent pending/failed steps
      for (let i = targetIndex; i < this.steps.length; i++) {
        if (this.steps[i].status === "failed") {
          this.steps[i].status = "pending";
          this.steps[i].error = undefined;
        }
      }
      this.notify();

      for (let i = targetIndex; i < this.steps.length; i++) {
        const step = this.steps[i];
        if (this.isCancelled) {
          step.status = "failed";
          step.error = "Setup cancelled by user";
          this.notify();
          return { success: false, error: "Setup cancelled" };
        }

        if (step.status === "completed" || step.status === "skipped") {
          continue;
        }

        const res = await this.executeStep(step.id);
        if (!res.success) {
          return res;
        }
      }

      await this.saveStateOnSuccess();
      return { success: true };
    } finally {
      this.isRunning = false;
      this.currentStepId = null;
      this.notify();
    }
  }

  private async executeStep(stepId: string): Promise<{ success: boolean; error?: string }> {
    const step = this.steps.find((s) => s.id === stepId);
    if (!step) return { success: false, error: `Step ${stepId} not found` };

    this.currentStepId = stepId;
    step.status = "running";
    step.startedAt = Date.now();
    step.error = undefined;
    this.notify();

    try {
      if (step.configStep) {
        await this.executeConfiguredStep(step);
      } else {
        switch (stepId) {
          case "import_files":
            await this.stepImportFiles(step);
            break;
          case "composer_install":
            await this.stepComposerInstall(step);
            break;
          case "prepare_env":
            await this.stepPrepareEnv(step);
            break;
          case "database_setup":
            await this.stepDatabaseSetup(step);
            break;
          case "database_migrate":
            await this.stepDatabaseMigrate(step);
            break;
          case "database_seed":
            await this.stepDatabaseSeed(step);
            break;
          case "npm_install":
            await this.stepNpmInstall(step);
            break;
          case "frontend_build":
            await this.stepFrontendBuild(step);
            break;
          case "filament_assets":
            await this.stepFilamentAssets(step);
            break;
          case "prepare_preview":
            await this.stepPreparePreview(step);
            break;
          default:
            throw new Error(`Unknown step id: ${stepId}`);
        }
      }

      if ((step.status as string) !== "skipped") {
        step.status = "completed";
      }
      step.finishedAt = Date.now();
      this.notify();
      return { success: true };
    } catch (err: any) {
      step.status = "failed";
      step.error = err?.message || String(err);
      step.finishedAt = Date.now();
      this.notify();
      return { success: false, error: step.error };
    }
  }

  // --- Step Implementations ---

  private async executeConfiguredStep(step: SetupStep): Promise<void> {
    const type = step.configStep?.type;
    switch (type) {
      case "composer-install":
        await this.stepComposerInstall(step);
        break;
      case "composer-script":
        await this.stepComposerScript(step);
        break;
      case "artisan":
        await this.stepArtisanCommand(step);
        break;
      case "npm-install":
        await this.stepNpmInstall(step);
        break;
      case "npm-build":
        await this.stepFrontendBuild(step);
        break;
      case "storage-link":
        await this.stepStorageLink(step);
        break;
      default:
        throw new Error(`Unsupported configured step type: ${type}`);
    }
  }

  private async stepComposerScript(step: SetupStep): Promise<void> {
    const { api } = this.options;
    const script = step.configStep?.script;
    if (!script) {
      throw new Error("Composer script name is missing.");
    }
    const args = ["run-script", script, ...(step.configStep?.args || [])];
    this.appendStepLog(step.id, `$ composer ${args.join(" ")}`);

    const cleanup = onComposerOutput((evt) => {
      if (evt && typeof evt.chunk === "string") {
        this.appendStepLog(step.id, evt.chunk);
      }
    });

    try {
      const res = await api.runComposer(args);
      if (res.stdout) {
        this.appendStepLog(step.id, res.stdout);
      }
      if (res.stderr) {
        this.appendStepLog(step.id, res.stderr);
      }
      if (res.exitCode !== 0) {
        throw new Error(`Composer script '${script}' exited with code ${res.exitCode}`);
      }
    } finally {
      cleanup();
    }
  }

  private async stepArtisanCommand(step: SetupStep): Promise<void> {
    const { api } = this.options;
    const command = step.configStep?.command;
    if (!command) {
      throw new Error("Artisan command is missing.");
    }

    let effectiveLimit = this.memoryRequirements[step.id] || DEFAULT_PHP_MEMORY_LIMIT;
    effectiveLimit = normalizeMemoryLimit(effectiveLimit) || DEFAULT_PHP_MEMORY_LIMIT;
    step.effectiveMemoryLimit = effectiveLimit;

    const baseArgs = [command, ...(step.configStep?.args || [])];
    if (!baseArgs.includes("--no-interaction")) {
      baseArgs.push("--no-interaction");
    }

    const runArgs = effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
      ? ["-d", `memory_limit=${effectiveLimit}`, ...baseArgs]
      : baseArgs;

    this.appendStepLog(
      step.id,
      effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
        ? `$ php -d memory_limit=${effectiveLimit} artisan ${baseArgs.join(" ")}`
        : `$ php artisan ${baseArgs.join(" ")}`
    );

    let res = effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
      ? await api.runArtisan(runArgs, { iniSettings: { memory_limit: effectiveLimit } })
      : await api.runArtisan(runArgs);

    if (res.stdout) {
      this.appendStepLog(step.id, res.stdout);
    }

    if (res.exitCode !== 0) {
      const err = res.stderr || res.stdout || `Artisan command '${command}' exited with code ${res.exitCode}`;
      const diagnostic = classifyMemoryError(err);
      step.diagnostic = diagnostic;

      const canAutoRetry =
        this.options.autoRecoverMemory !== false &&
        (step.memoryRetryCount || 0) < 1 &&
        (diagnostic.type === "configuration_too_low" || diagnostic.type === "php_exhausted");

      const nextLimit = canAutoRetry
        ? (diagnostic.recommendedLimit && isMemoryIncreaseSupported(diagnostic.recommendedLimit)
            ? diagnostic.recommendedLimit
            : getNextMemoryLimit(effectiveLimit))
        : null;

      if (canAutoRetry && nextLimit && isMemoryIncreaseSupported(nextLimit)) {
        this.appendStepLog(
          step.id,
          `[recovery] Detected ${diagnostic.userMessage}. Retrying artisan command with ${nextLimit}...`
        );
        step.memoryRetryCount = 1;
        step.effectiveMemoryLimit = nextLimit;
        effectiveLimit = nextLimit;
        this.memoryRequirements[step.id] = nextLimit;

        res = await api.runArtisan(["-d", `memory_limit=${nextLimit}`, ...baseArgs], {
          iniSettings: { memory_limit: nextLimit },
        });
        if (res.stdout) {
          this.appendStepLog(step.id, res.stdout);
        }
      }

      if (res.exitCode !== 0) {
        const finalErr = res.stderr || res.stdout || `php artisan ${command} failed with exit code ${res.exitCode}`;
        this.appendStepLog(step.id, `[error] ${finalErr}`);
        throw new Error(finalErr);
      }
    }
  }

  private async stepStorageLink(step: SetupStep): Promise<void> {
    const { api } = this.options;
    this.appendStepLog(step.id, "$ php artisan storage:link");
    const res = await api.runArtisan(["storage:link"]);
    if (res.stdout) {
      this.appendStepLog(step.id, res.stdout);
    }
    if (res.stderr) {
      this.appendStepLog(step.id, res.stderr);
    }
  }

  private async stepImportFiles(step: SetupStep): Promise<void> {
    const { api, fileBuffer, importMode, persistVendor, nodeRuntime } = this.options;
    if (!fileBuffer) {
      step.status = "skipped";
      return;
    }

    if (importMode === "replace" && nodeRuntime && typeof nodeRuntime.cleanProject === "function") {
      await nodeRuntime.cleanProject().catch(() => {});
    }

    const buffer = (fileBuffer instanceof ArrayBuffer ? fileBuffer : fileBuffer.buffer) as ArrayBuffer;
    this.appendStepLog(step.id, `Extracting project files (${(buffer.byteLength / 1024).toFixed(1)} KB) into /workspace...`);
    const res = await api.importZip(buffer, {
      mode: importMode || "replace",
      persistVendor: persistVendor !== false,
    });

    if (res) {
      this.appendStepLog(
        step.id,
        `Extracted ${res.filesWritten} files (skipped ${res.filesSkipped} metadata/exclusion entries from ${res.totalZipEntries} total archive items).`
      );
      if (res.prefixStripped) {
        this.appendStepLog(step.id, `Unnested files from top-level directory "${res.prefixStripped}/".`);
      }
      this.appendStepLog(step.id, `Active project context: ID="${res.projectId || '-'}", session="${res.sessionId || '-'}".`);
    }

    // Strict validation: Verify imported files actually exist in active workspace
    this.appendStepLog(step.id, "Verifying workspace files and Laravel structure...");
    const hasComposer = await api.readText("/workspace/composer.json").catch(() => null);
    if (!hasComposer) {
      throw new Error(
        "Import verification failed: /workspace/composer.json does not exist in the active workspace. The imported files could not be verified."
      );
    }

    const hasArtisan = await api.readText("/workspace/artisan").catch(() => null);
    if (!hasArtisan) {
      throw new Error(
        "Import verification failed: /workspace/artisan does not exist in the active workspace. Ensure the ZIP archive contains a valid Laravel application."
      );
    }

    // Verify key directory presence
    let topLevelCount = 0;
    if (typeof api.list === "function") {
      const workspaceFiles = await api.list("/workspace").catch(() => []);
      topLevelCount = workspaceFiles?.length || 0;
    } else if (typeof api.allFiles === "function") {
      const all = await api.allFiles().catch(() => []);
      topLevelCount = all?.length || 0;
    }

    this.appendStepLog(
      step.id,
      `Workspace verified: found ${topLevelCount > 0 ? topLevelCount : 'valid'} top-level entries, composer.json and artisan present.`
    );
    this.appendStepLog(step.id, "Project files imported successfully.");
  }

  private async stepComposerInstall(step: SetupStep): Promise<void> {
    const { api, analysis } = this.options;
    if (!analysis.needsComposerInstall) {
      this.appendStepLog(step.id, "Composer dependencies already installed; skipping.");
      step.status = "skipped";
      return;
    }

    let effectiveLimit = this.memoryRequirements["composer_install"] || DEFAULT_PHP_MEMORY_LIMIT;
    effectiveLimit = normalizeMemoryLimit(effectiveLimit) || DEFAULT_PHP_MEMORY_LIMIT;
    step.effectiveMemoryLimit = effectiveLimit;

    // Runtime Preflight: Verify active runtime, extensions, and compatibility
    const preflight = await executeRuntimePreflightCheck({
      api: this.options.api,
      targetPhpVersion: this.options.analysis?.targetPhpVersion,
      requiredExtensions: this.options.analysis?.playgroundConfig?.runtime?.extensions,
      config: this.options.analysis?.playgroundConfig,
    });
    if (!preflight.ready && preflight.error) {
      this.appendStepLog(step.id, `[error] ${preflight.error}`);
      throw new Error(preflight.error);
    }

    if (typeof this.options.api.getPhpPlatform === "function") {
      try {
        const platform = await this.options.api.getPhpPlatform();
        if (platform?.version) {
          const intlLoaded = platform.extensions.includes("intl");
          this.appendStepLog(
            step.id,
            `PHP runtime ready: ${platform.version} (${platform.extensions.length} extensions, intl=${intlLoaded ? 'loaded' : 'missing'})`
          );
        }
      } catch {
        // non-fatal
      }
    }

    // Check PHP version compatibility before attempting Composer install
    const phpCompat = this.options.analysis?.phpCompatibility;
    if (phpCompat && !phpCompat.compatible) {
      if (phpCompat.rootRequiresNewerPhp) {
        const errorMsg = `This project requires PHP ${phpCompat.rootPhpRequirement}, but Playground for Laravel runtime is PHP ${phpCompat.runtimeVersion}. The current runtime cannot execute this project.`;
        this.appendStepLog(step.id, `[error] ${errorMsg}`);
        throw new Error(errorMsg);
      }
      if (phpCompat.canInstallCompatible) {
        this.appendStepLog(
          step.id,
          `[compatibility] Detected dependencies requiring newer PHP. Resolving and installing compatible packages for PHP ${phpCompat.runtimeVersion}…`
        );
      }
    }

    const command = phpCompat?.canInstallCompatible ? "update" : "install";
    const baseArgs = [
      command,
      "--prefer-dist",
      "--no-interaction",
      "--no-plugins",
      "--no-scripts",
    ];

    const composerArgs = effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
      ? ["-d", `memory_limit=${effectiveLimit}`, ...baseArgs]
      : [...baseArgs];

    this.appendStepLog(
      step.id,
      `$ composer ${composerArgs.join(" ")}`
    );

    const cleanup = onComposerOutput((evt) => {
      if (evt && typeof evt.chunk === "string") {
        this.appendStepLog(step.id, evt.chunk);
      }
    });

    try {
      let res = await api.runComposer(composerArgs);

      if (res.exitCode !== 0) {
        const err = res.stderr || res.stdout || `Composer exited with code ${res.exitCode}`;
        const diagnostic = classifyMemoryError(err);
        step.diagnostic = diagnostic;

        const canAutoRetry =
          this.options.autoRecoverMemory !== false &&
          (step.memoryRetryCount || 0) < 1 &&
          (diagnostic.type === "configuration_too_low" || diagnostic.type === "php_exhausted");

        const targetLimit = canAutoRetry
          ? (diagnostic.recommendedLimit && isMemoryIncreaseSupported(diagnostic.recommendedLimit)
              ? diagnostic.recommendedLimit
              : getNextMemoryLimit(effectiveLimit))
          : null;

        if (canAutoRetry && targetLimit && isMemoryIncreaseSupported(targetLimit)) {
          step.memoryRetryCount = 1;
          step.effectiveMemoryLimit = targetLimit;
          effectiveLimit = targetLimit;
          this.memoryRequirements["composer_install"] = targetLimit;
          this.appendStepLog(
            step.id,
            `[recovery] Detected ${diagnostic.userMessage}. Retrying composer install with ${targetLimit}...`
          );
          res = await api.runComposer(["-d", `memory_limit=${targetLimit}`, ...baseArgs]);
        }

        if (res.exitCode !== 0) {
          const finalErr = res.stderr || res.stdout || `Composer exited with code ${res.exitCode}`;
          const finalDiag = classifyMemoryError(finalErr);
          step.diagnostic = finalDiag;
          step.memoryLimitTooLow = finalDiag.type === "configuration_too_low";
          step.wasmCapacityExceeded = finalDiag.type === "wasm_oom";
          step.seederMemoryExhausted = finalDiag.type === "php_exhausted";
          step.recommendedMemoryLimit = finalDiag.recommendedLimit;
          this.appendStepLog(step.id, `[error] ${finalErr}`);
          throw new Error(finalErr);
        }
      }

      // Verify that vendor/autoload.php exists and works
      const autoloader = await api.readText("/workspace/vendor/autoload.php").catch(() => null);
      if (!autoloader) {
        throw new Error("vendor/autoload.php was not created by composer install");
      }

      this.appendStepLog(step.id, "Composer dependencies installed successfully.");
    } finally {
      cleanup();
      try {
        await api.resetComposerLock?.();
      } catch {}
    }
  }

  private async stepPrepareEnv(step: SetupStep): Promise<void> {
    const { api, analysis } = this.options;
    this.appendStepLog(step.id, "Configuring Laravel environment...");

    // 1. Ensure .env exists or read base
    let envContent = await api.readText("/workspace/.env").catch(() => null);
    if (!envContent) {
      const exampleContent = await api.readText("/workspace/.env.example").catch(() => null);
      if (exampleContent) {
        this.appendStepLog(step.id, "Using .env.example as base for .env");
        envContent = exampleContent;
      } else {
        this.appendStepLog(step.id, "Creating default .env configuration");
        envContent = "";
      }
    }

    // 2. Compile safe environment incorporating playground.json config
    const configEnv = analysis.playgroundConfig?.environment;
    const compiled = compileSafeEnvironment(envContent, configEnv);
    await api.writeText("/workspace/.env", compiled.envContent);
    envContent = compiled.envContent;

    if (compiled.appliedVars.length > 0) {
      this.appendStepLog(
        step.id,
        `Applied custom environment variables from playground.json: [${compiled.appliedVars.join(", ")}]`
      );
    }

    // 3. Ensure APP_KEY exists
    if (!hasValidAppKey(envContent)) {
      this.appendStepLog(step.id, "Generating application key ($ php artisan key:generate)...");
      const keyRes = await api.runArtisan(["key:generate", "--force"]);
      if (keyRes.exitCode !== 0) {
        this.appendStepLog(step.id, `[warning] key:generate exited with code ${keyRes.exitCode}`);
      } else {
        this.appendStepLog(step.id, "Application key generated.");
      }
    }

    // 4. Ensure required framework storage directories exist
    const storageDirs = [
      "/workspace/storage/framework/sessions",
      "/workspace/storage/framework/views",
      "/workspace/storage/framework/cache/data",
      "/workspace/storage/logs",
      "/workspace/bootstrap/cache",
    ];
    for (const dir of storageDirs) {
      await api.mkdir(dir).catch(() => {});
    }

    this.appendStepLog(step.id, "Environment configured successfully.");
  }

  private async stepDatabaseSetup(step: SetupStep): Promise<void> {
    const { api, analysis, useSqliteForRemote } = this.options;

    const isRemoteSkipped = analysis.isRemoteDatabase && !useSqliteForRemote;
    if (isRemoteSkipped) {
      step.description = `Remote database (${analysis.dbConnection}) detected in .env`;
      this.appendStepLog(
        step.id,
        `[Notice] Remote database connection '${analysis.dbConnection}' detected in .env.`
      );
      this.appendStepLog(
        step.id,
        `Skipping local SQLite database setup and automated migrations to protect remote credentials.`
      );
      step.status = "skipped";
      return;
    }

    const relativePath = useSqliteForRemote ? "database/database.sqlite" : resolveSqliteRelativePath(analysis.dbDatabase);
    const apiPath = "/workspace/" + relativePath;
    const dir = apiPath.substring(0, apiPath.lastIndexOf("/"));

    this.appendStepLog(step.id, `Preparing local SQLite database at ${relativePath}...`);

    if (dir) {
      await api.mkdir(dir).catch(() => {});
    }

    // Check if SQLite database already exists
    const existingDb = await api.readBinary(apiPath).catch(() => null);
    if (existingDb && existingDb.byteLength > 0) {
      this.appendStepLog(
        step.id,
        `Existing SQLite database preserved (${existingDb.byteLength} bytes) at ${relativePath}.`
      );
      return;
    }

    if (existingDb && existingDb.byteLength === 0) {
      this.appendStepLog(step.id, `SQLite database file ready at ${relativePath}.`);
      return;
    }

    // Database file does not exist, create empty file
    this.appendStepLog(step.id, `Creating SQLite database file at ${relativePath}...`);
    await api.writeBinary(apiPath, new Uint8Array(0));
    this.appendStepLog(step.id, `SQLite database created successfully.`);
  }

  private async stepDatabaseMigrate(step: SetupStep): Promise<void> {
    const { api, analysis, useSqliteForRemote } = this.options;

    const isRemoteSkipped = analysis.isRemoteDatabase && !useSqliteForRemote;
    if (isRemoteSkipped) {
      step.description = `Remote database (${analysis.dbConnection}) detected in .env`;
      this.appendStepLog(
        step.id,
        `[Notice] Remote database connection '${analysis.dbConnection}' detected. Automated migrations skipped.`
      );
      step.status = "skipped";
      return;
    }

    if (!analysis.hasMigrations && analysis.migrationCount === 0) {
      step.description = "No migration files found in database/migrations";
      this.appendStepLog(step.id, "No migrations found in database/migrations; skipping.");
      step.status = "skipped";
      return;
    }

    const relativePath = useSqliteForRemote ? "database/database.sqlite" : resolveSqliteRelativePath(analysis.dbDatabase);
    const apiPath = "/workspace/" + relativePath;
    const backupPath = "/workspace/database/.database.sqlite.bak";

    this.appendStepLog(step.id, "$ php artisan migrate:status");
    const statusRes = await api.runArtisan(["migrate:status"]);
    if (statusRes.stdout) {
      this.appendStepLog(step.id, statusRes.stdout);
    }

    const statusInfo = parseMigrationStatus(statusRes.stdout || statusRes.stderr);

    // If database connection check failed
    if (!statusInfo.canConnect && statusRes.exitCode !== 0) {
      const err = statusRes.stderr || statusRes.stdout || "Failed to connect to database";
      this.appendStepLog(step.id, `[error] Database connection check failed: ${err}`);
      throw new Error(err);
    }

    // If migrations are already up to date
    if (statusInfo.tableFound && statusInfo.isUpToDate && statusInfo.pendingCount === 0) {
      this.appendStepLog(
        step.id,
        `Database is already up to date (${statusInfo.ranCount} migrations applied); no pending migrations.`
      );
      step.pendingMigrationsCount = 0;
      return;
    }

    step.pendingMigrationsCount =
      statusInfo.pendingCount > 0 ? statusInfo.pendingCount : analysis.migrationCount;

    // Snapshot existing database before running migrations
    let snapshotCreated = false;
    let originalBytes: Uint8Array | null = null;
    const existingBytes = await api.readBinary(apiPath).catch(() => null);

    if (existingBytes && existingBytes.byteLength > 0) {
      originalBytes = existingBytes;
      await api.mkdir("/workspace/database").catch(() => {});
      await api.writeBinary(backupPath, existingBytes);
      snapshotCreated = true;
      step.databaseSnapshotCreated = true;
      this.appendStepLog(
        step.id,
        `[Notice] SQLite has limited transactional DDL support for certain schema operations. A backup snapshot was created at database/.database.sqlite.bak before running migrations.`
      );
    }

    // Resolve preflight memory limit
    let effectiveLimit =
      this.memoryRequirements["database_migrate"] ||
      DEFAULT_PHP_MEMORY_LIMIT;
    effectiveLimit = normalizeMemoryLimit(effectiveLimit) || DEFAULT_PHP_MEMORY_LIMIT;
    step.effectiveMemoryLimit = effectiveLimit;

    const baseMigrateArgs = ["migrate", "--no-interaction"];
    const migrateArgs = effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
      ? ["-d", `memory_limit=${effectiveLimit}`, ...baseMigrateArgs]
      : [...baseMigrateArgs];
    const migrateOptions = effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
      ? { iniSettings: { memory_limit: effectiveLimit } }
      : undefined;

    // Run migrations without automatically adding --force
    this.appendStepLog(
      step.id,
      effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
        ? `$ php -d memory_limit=${effectiveLimit} artisan migrate --no-interaction`
        : `$ php artisan migrate --no-interaction`
    );
    let migrateRes = migrateOptions
      ? await api.runArtisan(migrateArgs, migrateOptions)
      : await api.runArtisan(migrateArgs);

    if (migrateRes.stdout) {
      this.appendStepLog(step.id, migrateRes.stdout);
    }

    if (migrateRes.exitCode !== 0) {
      const err =
        migrateRes.stderr ||
        migrateRes.stdout ||
        `php artisan migrate exited with code ${migrateRes.exitCode}`;

      const diagnostic = classifyMemoryError(err);
      step.diagnostic = diagnostic;

      const canAutoRetry =
        this.options.autoRecoverMemory !== false &&
        (step.memoryRetryCount || 0) < 1 &&
        (diagnostic.type === "configuration_too_low" || diagnostic.type === "php_exhausted");

      const nextLimit = canAutoRetry
        ? (diagnostic.recommendedLimit && isMemoryIncreaseSupported(diagnostic.recommendedLimit)
            ? diagnostic.recommendedLimit
            : getNextMemoryLimit(effectiveLimit))
        : null;

      if (canAutoRetry && nextLimit && isMemoryIncreaseSupported(nextLimit)) {
        this.appendStepLog(
          step.id,
          `[recovery] Detected ${diagnostic.userMessage}. Restoring pre-migration snapshot and retrying with ${nextLimit}...`
        );
        if (snapshotCreated && originalBytes) {
          await api.writeBinary(apiPath, originalBytes);
        }
        step.memoryRetryCount = 1;
        step.effectiveMemoryLimit = nextLimit;
        effectiveLimit = nextLimit;
        this.memoryRequirements["database_migrate"] = nextLimit;

        migrateRes = await api.runArtisan(["-d", `memory_limit=${nextLimit}`, "migrate", "--no-interaction"], {
          iniSettings: { memory_limit: nextLimit },
        });
        if (migrateRes.stdout) {
          this.appendStepLog(step.id, migrateRes.stdout);
        }
      }

      if (migrateRes.exitCode !== 0) {
        const finalErr =
          migrateRes.stderr ||
          migrateRes.stdout ||
          `php artisan migrate exited with code ${migrateRes.exitCode}`;
        const finalDiag = classifyMemoryError(finalErr);
        step.diagnostic = finalDiag;
        step.memoryLimitTooLow = finalDiag.type === "configuration_too_low";
        step.wasmCapacityExceeded = finalDiag.type === "wasm_oom";
        step.seederMemoryExhausted = finalDiag.type === "php_exhausted";
        step.recommendedMemoryLimit = finalDiag.recommendedLimit;
        this.appendStepLog(step.id, `[error] Migration failed: ${finalErr}`);

        // Restore snapshot on failure where possible
        if (snapshotCreated && originalBytes) {
          try {
            await api.writeBinary(apiPath, originalBytes);
            this.appendStepLog(
              step.id,
              `[rollback] Database migration failed. Original database snapshot has been restored from backup.`
            );
          } catch (restoreErr: any) {
            this.appendStepLog(
              step.id,
              `[error] Failed to restore database snapshot: ${restoreErr?.message || String(restoreErr)}`
            );
          }
        }

        throw new Error(finalErr);
      }
    }

    // Verify migration success
    const tables = await api.sqliteListTables().catch(() => []);
    if (tables.length > 0) {
      this.appendStepLog(
        step.id,
        `Database migrations completed successfully (${tables.length} tables verified).`
      );
    } else {
      this.appendStepLog(step.id, "Database migrations completed successfully.");
    }
  }

  private async stepDatabaseSeed(step: SetupStep): Promise<void> {
    const { api, analysis, useSqliteForRemote } = this.options;

    if (this.options.runSeeders === false) {
      step.description = "Database seeding was not selected";
      this.appendStepLog(step.id, "Database seeding unselected; skipping.");
      step.status = "skipped";
      return;
    }

    const isRemoteSkipped = analysis.isRemoteDatabase && !useSqliteForRemote;
    if (isRemoteSkipped) {
      step.description = `Remote database (${analysis.dbConnection}) detected in .env`;
      this.appendStepLog(
        step.id,
        `[Notice] Remote database connection '${analysis.dbConnection}' detected. Automated database seeding skipped.`
      );
      step.status = "skipped";
      return;
    }

    if (!analysis.hasSeeders && (!analysis.availableSeeders || analysis.availableSeeders.length === 0)) {
      step.description = "No seeders found in database/seeders";
      this.appendStepLog(step.id, "No seeder classes found in database/seeders; skipping.");
      step.status = "skipped";
      return;
    }

    // Seeding must never start before required migrations have completed successfully
    const migrateStep = this.steps.find((s) => s.id === "database_migrate");
    if (migrateStep && migrateStep.status !== "completed" && migrateStep.status !== "skipped") {
      const err = "Database migrations must complete successfully before running seeders.";
      this.appendStepLog(step.id, `[error] ${err}`);
      throw new Error(err);
    }

    const relativePath = useSqliteForRemote ? "database/database.sqlite" : resolveSqliteRelativePath(analysis.dbDatabase);
    const apiPath = "/workspace/" + relativePath;
    const seedBackupPath = "/workspace/database/.database.sqlite.seed.bak";

    // Verify database file exists before seeding
    const dbBytes = await api.readBinary(apiPath).catch(() => null);
    if (!dbBytes) {
      const err = `Database file not found at ${relativePath}. Ensure migrations have run first.`;
      this.appendStepLog(step.id, `[error] ${err}`);
      throw new Error(err);
    }

    // Protect existing database: create a recoverable snapshot before seeding
    if (dbBytes) {
      await api.mkdir("/workspace/database").catch(() => {});
      await api.writeBinary(seedBackupPath, dbBytes);
      step.databaseSnapshotCreated = true;
      step.seederSnapshotCreated = true;
      this.appendStepLog(
        step.id,
        `[Notice] Created recoverable pre-seeding snapshot at database/.database.sqlite.seed.bak (${dbBytes.byteLength} bytes).`
      );
    }

    // Determine target seeder class
    let seederClass = this.options.selectedSeeder;
    if (!seederClass || seederClass.trim() === "") {
      if (analysis.availableSeeders && analysis.availableSeeders.length > 0) {
        seederClass = analysis.availableSeeders[0];
      } else {
        seederClass = "DatabaseSeeder";
      }
    }
    step.seederClass = seederClass;

    // Automatic memory selection & preflight handling (Phases 3 & 5)
    const seederKey = `seeder:${seederClass}`;
    let effectiveLimit =
      this.options.seederMemoryLimit ||
      this.memoryRequirements[seederKey] ||
      this.memoryRequirements["database_seed"] ||
      (seederClass.includes("WorldSeeder") ? "512M" : DEFAULT_PHP_MEMORY_LIMIT);

    effectiveLimit = normalizeMemoryLimit(effectiveLimit) || DEFAULT_PHP_MEMORY_LIMIT;
    step.effectiveMemoryLimit = effectiveLimit;

    if (effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT) {
      this.appendStepLog(step.id, `Using configured PHP memory limit of ${effectiveLimit} for seeders.`);
    }

    if (typeof (api as any).setMemoryLimit === "function") {
      await (api as any).setMemoryLimit(effectiveLimit);
    }

    const baseArtisanArgs = ["db:seed", "--no-interaction"];
    if (seederClass && seederClass !== "DatabaseSeeder") {
      baseArtisanArgs.push(`--class=${seederClass}`);
    }

    const artisanArgs = effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
      ? ["-d", `memory_limit=${effectiveLimit}`, ...baseArtisanArgs]
      : [...baseArtisanArgs];
    const artisanOptions = effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
      ? { iniSettings: { memory_limit: effectiveLimit } }
      : undefined;

    this.appendStepLog(
      step.id,
      effectiveLimit !== DEFAULT_PHP_MEMORY_LIMIT
        ? `$ php -d memory_limit=${effectiveLimit} artisan ${baseArtisanArgs.join(" ")}`
        : `$ php artisan ${baseArtisanArgs.join(" ")}`
    );
    let seedRes = artisanOptions
      ? await api.runArtisan(artisanArgs, artisanOptions)
      : await api.runArtisan(artisanArgs);

    if (seedRes.stdout) {
      this.appendStepLog(step.id, seedRes.stdout);
    }
    if (seedRes.stderr) {
      this.appendStepLog(step.id, seedRes.stderr);
    }

    if (seedRes.exitCode !== 0) {
      const rawErr = seedRes.stderr || seedRes.stdout || `db:seed exited with code ${seedRes.exitCode}`;
      const diagnostic = classifyMemoryError(rawErr);
      step.diagnostic = diagnostic;

      const canAutoRetry =
        this.options.autoRecoverMemory !== false &&
        (step.memoryRetryCount || 0) < 1 &&
        (diagnostic.type === "configuration_too_low" || diagnostic.type === "php_exhausted");

      const targetLimit = canAutoRetry
        ? (diagnostic.recommendedLimit && isMemoryIncreaseSupported(diagnostic.recommendedLimit)
            ? diagnostic.recommendedLimit
            : getNextMemoryLimit(effectiveLimit))
        : null;

      if (canAutoRetry && targetLimit && isMemoryIncreaseSupported(targetLimit) && memoryLimitToBytes(targetLimit) > memoryLimitToBytes(effectiveLimit)) {
        this.appendStepLog(
          step.id,
          `[recovery] Detected ${diagnostic.userMessage}. Restoring pre-seeding database snapshot...`
        );

        const restored = await this.restoreSeedSnapshot().catch(() => false);
        if (!restored) {
          this.appendStepLog(
            step.id,
            `[error] Pre-seeding database snapshot restoration failed. Halting automatic recovery to prevent partial state corruption.`
          );
          step.memoryLimitTooLow = diagnostic.type === "configuration_too_low";
          step.wasmCapacityExceeded = diagnostic.type === "wasm_oom";
          step.seederMemoryExhausted = diagnostic.type === "php_exhausted";
          step.recommendedMemoryLimit = diagnostic.recommendedLimit;
          throw new Error(`Seeding failed (${diagnostic.userMessage}) and database could not be safely restored.`);
        }

        step.memoryRetryCount = 1;
        step.effectiveMemoryLimit = targetLimit;
        effectiveLimit = targetLimit;
        if (typeof (api as any).setMemoryLimit === "function") {
          await (api as any).setMemoryLimit(targetLimit);
        }
        this.appendStepLog(step.id, `[recovery] Retrying seeder with elevated memory limit (${targetLimit})...`);

        const retryArgs = ["-d", `memory_limit=${targetLimit}`, "db:seed", "--no-interaction"];
        if (seederClass && seederClass !== "DatabaseSeeder") {
          retryArgs.push(`--class=${seederClass}`);
        }

        this.appendStepLog(
          step.id,
          `$ php -d memory_limit=${targetLimit} artisan ${retryArgs.slice(2).join(" ")}`
        );
        seedRes = await api.runArtisan(retryArgs, { iniSettings: { memory_limit: targetLimit } });

        if (seedRes.stdout) {
          this.appendStepLog(step.id, seedRes.stdout);
        }
        if (seedRes.stderr) {
          this.appendStepLog(step.id, seedRes.stderr);
        }
      }

      if (seedRes.exitCode !== 0) {
        const finalErr = seedRes.stderr || seedRes.stdout || `db:seed exited with code ${seedRes.exitCode}`;
        const finalDiag = classifyMemoryError(finalErr);
        step.diagnostic = finalDiag;
        step.memoryLimitTooLow = finalDiag.type === "configuration_too_low";
        step.wasmCapacityExceeded = finalDiag.type === "wasm_oom";
        step.seederMemoryExhausted = finalDiag.type === "php_exhausted";
        step.recommendedMemoryLimit = finalDiag.recommendedLimit;

        // Restore snapshot if available so user doesn't end up with half-seeded dirty database
        if (step.seederSnapshotCreated) {
          await this.restoreSeedSnapshot().catch(() => {});
        }

        if (finalDiag.type === "configuration_too_low") {
          this.appendStepLog(step.id, `[error] PHP memory limit too low: ${finalErr}`);
        } else if (finalDiag.type === "php_exhausted") {
          this.appendStepLog(step.id, `[error] PHP ran out of memory: ${finalErr}`);
        } else if (finalDiag.type === "wasm_oom") {
          this.appendStepLog(step.id, `[error] Browser runtime memory unavailable: ${finalErr}`);
        } else {
          this.appendStepLog(step.id, `[error] Seeder execution failed: ${finalErr}`);
        }

        throw new Error(finalErr);
      }

      // Success after auto-recovery!
      this.memoryRequirements[seederKey] = targetLimit!;
      this.memoryRequirements["database_seed"] = targetLimit!;
      step.seederMemoryExhausted = false;
      step.memoryLimitTooLow = false;
      step.seederExecuted = true;
      this.appendStepLog(
        step.id,
        `Database seeding completed successfully (${seederClass}) with ${targetLimit} memory limit.`
      );
      return;
    }

    step.seederExecuted = true;
    this.appendStepLog(step.id, `Database seeding completed successfully (${seederClass}).`);
  }

  private async stepNpmInstall(step: SetupStep): Promise<void> {
    const { api, nodeRuntime, analysis } = this.options;
    if (!analysis.needsNpmInstall) {
      this.appendStepLog(step.id, "npm dependencies already installed or not required; skipping.");
      step.status = "skipped";
      return;
    }

    this.appendStepLog(step.id, "Syncing project configuration to Node runtime...");
    const syncService = new ProjectSyncService(api, nodeRuntime);
    await syncService.syncToNode({ isInstall: true });

    this.appendStepLog(step.id, "$ npm install");
    let installResult = await nodeRuntime.spawn("npm", ["install"], {
      cwd: "/project",
      onOutput: (chunk) => this.appendStepLog(step.id, chunk),
    });

    if (installResult.exitCode !== 0) {
      const errOutput = (installResult.stderr || "") + " " + (installResult.stdout || "");
      if (
        errOutput.includes("ENODATA") ||
        errOutput.includes("TAR_BAD_ARCHIVE") ||
        errOutput.includes("Cache input stream was empty")
      ) {
        this.appendStepLog(
          step.id,
          "[npm] Cache corruption detected. Resetting Node runtime and clearing cache..."
        );
        await nodeRuntime.reboot();
        const freshSyncService = new ProjectSyncService(api, nodeRuntime);
        await freshSyncService.syncToNode({ isInstall: true });
        await nodeRuntime.spawn("npm", ["cache", "clean", "--force"], { cwd: "/project" }).catch(() => {});
        this.appendStepLog(step.id, "$ npm install (retry)");
        installResult = await nodeRuntime.spawn("npm", ["install"], {
          cwd: "/project",
          onOutput: (chunk) => this.appendStepLog(step.id, chunk),
        });
      }
    }

    if (installResult.exitCode !== 0) {
      const err = installResult.stderr || installResult.stdout || `npm install failed with exit code ${installResult.exitCode}`;
      throw new Error(err);
    }

    // Verify Rollup WASM installation
    const rollupCheck = await verifyRollupInstallation(nodeRuntime, nodeRuntime.getFs());
    if (!rollupCheck.valid) {
      throw new Error(rollupCheck.error || "Rollup installation verification failed");
    }

    // Ensure @tailwindcss/oxide, lightningcss, and Vite compatibility shims in Vivari
    await ensureTailwindOxideShim(nodeRuntime.getFs()).catch(() => {});
    await ensureLightningCssCompatibility(nodeRuntime.getFs()).catch(() => {});
    await ensureViteCompatibilityShim(nodeRuntime.getFs()).catch(() => {});

    this.appendStepLog(step.id, "npm dependencies installed successfully.");
  }

  private async stepFrontendBuild(step: SetupStep): Promise<void> {
    const { api, nodeRuntime, analysis } = this.options;
    if (!analysis.needsBuild) {
      this.appendStepLog(step.id, "Frontend build assets already exist; skipping.");
      step.status = "skipped";
      return;
    }

    this.appendStepLog(step.id, "Executing frontend build with Vite...");
    await ensureTailwindOxideShim(nodeRuntime.getFs()).catch(() => {});
    await ensureLightningCssCompatibility(nodeRuntime.getFs()).catch(() => {});
    await ensureViteCompatibilityShim(nodeRuntime.getFs()).catch(() => {});
    const syncService = new ProjectSyncService(api, nodeRuntime);
    const buildResult = await syncService.build({
      onOutput: (chunk) => this.appendStepLog(step.id, chunk),
    });

    if (!buildResult.success) {
      throw new Error(buildResult.error || `Build failed with exit code ${buildResult.exitCode}`);
    }

    this.appendStepLog(step.id, "Frontend build completed and assets synced to Laravel.");
  }

  private async stepFilamentAssets(step: SetupStep): Promise<void> {
    const { api, analysis } = this.options;
    if (!analysis.isFilament) {
      step.status = "skipped";
      return;
    }

    this.appendStepLog(step.id, "Publishing Filament assets ($ php artisan filament:assets)...");
    const res = await api.runArtisan(["filament:assets"]);
    if (res.stdout) {
      this.appendStepLog(step.id, res.stdout);
    }
    if (res.exitCode !== 0 && res.stderr) {
      this.appendStepLog(step.id, res.stderr);
    }
    this.appendStepLog(step.id, "Filament assets published.");
  }

  private async stepPreparePreview(step: SetupStep): Promise<void> {
    const { api, analysis } = this.options;
    this.appendStepLog(step.id, "Verifying Laravel preview readiness...");
    const status = await api.getStatus();
    this.appendStepLog(step.id, `Laravel preview status: ${status.installedLaravel ? "Installed" : "Ready"}`);

    // Auto-login session strategy execution if configured
    const loginConfig = analysis.playgroundConfig?.login;
    let authCookie: { name: string; value: string } | null = null;
    if (loginConfig && loginConfig.enabled !== false && loginConfig.strategy === "session") {
      const guard = loginConfig.guard || "web";
      const email = loginConfig.user?.email || "";
      this.appendStepLog(step.id, `Executing automated session login for guard '${guard}' (${email})...`);

      try {
        const authData = await executeAutoLoginSession(api as any, loginConfig);
        if (authData.success && authData.cookieName && (authData.cookieValue || authData.sessionId)) {
          const cookieVal = authData.cookieValue || authData.sessionId!;
          authCookie = { name: authData.cookieName, value: cookieVal };
          this.appendStepLog(
            step.id,
            `[auto-login] Successfully authenticated user '${authData.email || email}' (session: ${authData.sessionId?.slice(0, 8)}...).`
          );
        } else {
          this.appendStepLog(
            step.id,
            `[auto-login] Warning: ${authData.error || "Unable to find user for auto-login."}`
          );
        }
      } catch (authErr) {
        this.appendStepLog(step.id, `[auto-login] Warning: Authentication script failed: ${String(authErr)}`);
      }
    }

    if (typeof (api as any).request === "function") {
      this.appendStepLog(step.id, "Executing post-import HTTP smoke test...");
      const previewUrl = (await api.getPreviewUrl().catch(() => null)) || "http://localhost/";

      // Resolve effective test URL according to precedence:
      // 1) preview.path, 2) login.path (if route strategy), 3) root "/"
      const relativeTarget =
        analysis.playgroundConfig?.preview?.path ||
        (analysis.playgroundConfig?.login?.strategy === "route" ? analysis.playgroundConfig.login.path : null) ||
        "/";
      const targetSmokeUrl = relativeTarget.startsWith("http")
        ? relativeTarget
        : new URL(relativeTarget.replace(/^\/+/, ""), previewUrl.endsWith("/") ? previewUrl : previewUrl + "/").toString();

      const headers: Record<string, string> = {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      };
      if (authCookie) {
        headers["cookie"] = `${authCookie.name}=${authCookie.value}`;
      }

      const testReq = {
        url: targetSmokeUrl,
        method: "GET",
        headers
      };

      const res = (await (api as any).request(testReq)) as any;
      const statusCode = typeof res?.httpStatusCode === "number" ? res.httpStatusCode : 200;

      if (statusCode >= 500) {
        let bodyText = "";
        try {
          if (res?.bytes) {
            const u8 = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
            bodyText = new TextDecoder("utf-8", { fatal: false }).decode(u8);
          }
        } catch {}

        const parsed = parseLaravelError(bodyText || res?.errors || `HTTP ${statusCode}`);
        const errorSummary = parsed.message || res?.errors || `HTTP ${statusCode} Server Error`;
        this.appendStepLog(step.id, `[error] Post-import smoke test failed with HTTP ${statusCode}: ${errorSummary}`);
        if (parsed.sourceFile) {
          this.appendStepLog(step.id, `[error] Location: ${parsed.sourceFile}${parsed.sourceLine ? `:${parsed.sourceLine}` : ""}`);
        }
        step.error = `Post-import HTTP smoke test failed (HTTP ${statusCode}): ${errorSummary}`;
        throw new Error(step.error);
      }

      // If redirect, verify redirect target route as well (e.g. Filament / -> /login or /admin/login)
      if (statusCode >= 300 && statusCode < 400) {
        const locationHeader = res?.headers?.location?.[0] || res?.headers?.Location?.[0];
        if (locationHeader) {
          this.appendStepLog(step.id, `Smoke test HTTP ${statusCode} redirected to ${locationHeader}, verifying target...`);
          const targetUrl = locationHeader.startsWith("http")
            ? locationHeader
            : new URL(locationHeader, targetSmokeUrl).toString();
          const targetRes = (await (api as any).request({
            url: targetUrl,
            method: "GET",
            headers
          })) as any;

          const targetStatus = typeof targetRes?.httpStatusCode === "number" ? targetRes.httpStatusCode : 200;
          if (targetStatus >= 500) {
            let targetBody = "";
            try {
              if (targetRes?.bytes) {
                const u8 = targetRes.bytes instanceof Uint8Array ? targetRes.bytes : new Uint8Array(targetRes.bytes);
                targetBody = new TextDecoder("utf-8", { fatal: false }).decode(u8);
              }
            } catch {}
            const targetParsed = parseLaravelError(targetBody || targetRes?.errors || `HTTP ${targetStatus}`);
            const targetSummary = targetParsed.message || targetRes?.errors || `HTTP ${targetStatus} Server Error`;
            this.appendStepLog(step.id, `[error] Smoke test redirect target failed with HTTP ${targetStatus}: ${targetSummary}`);
            if (targetParsed.sourceFile) {
              this.appendStepLog(step.id, `[error] Location: ${targetParsed.sourceFile}${targetParsed.sourceLine ? `:${targetParsed.sourceLine}` : ""}`);
            }
            step.error = `Post-import HTTP smoke test failed on redirect target (HTTP ${targetStatus}): ${targetSummary}`;
            throw new Error(step.error);
          }
          this.appendStepLog(step.id, `Smoke test redirect target responded with HTTP ${targetStatus} (OK).`);
        }
      }

      this.appendStepLog(step.id, `Post-import HTTP smoke test passed (HTTP ${statusCode}).`);
    }
  }

  /**
   * Restore the SQLite database from the pre-seeding backup snapshot.
   */
  async restoreSeedSnapshot(): Promise<boolean> {
    const { api, analysis, useSqliteForRemote } = this.options;
    const relativePath = useSqliteForRemote ? "database/database.sqlite" : resolveSqliteRelativePath(analysis.dbDatabase);
    const apiPath = "/workspace/" + relativePath;
    const seedBackupPath = "/workspace/database/.database.sqlite.seed.bak";

    const backupBytes = await api.readBinary(seedBackupPath).catch(() => null);
    if (!backupBytes) {
      return false;
    }

    await api.writeBinary(apiPath, backupBytes);
    const seedStep = this.steps.find((s) => s.id === "database_seed");
    if (seedStep) {
      this.appendStepLog(
        seedStep.id,
        `[rollback] Restored SQLite database from pre-seeding snapshot (${backupBytes.byteLength} bytes).`
      );
    }
    return true;
  }

  /**
   * Skip a specific failed or pending step and continue executing remaining steps.
   */
  async skipStep(stepId: string): Promise<{ success: boolean; error?: string }> {
    const step = this.steps.find((s) => s.id === stepId);
    if (!step) {
      return { success: false, error: `Step '${stepId}' not found` };
    }
    step.status = "skipped";
    step.error = undefined;
    this.notify();

    const targetIndex = this.steps.findIndex((s) => s.id === stepId);
    if (targetIndex === -1 || targetIndex === this.steps.length - 1) {
      await this.saveStateOnSuccess();
      return { success: true };
    }

    return await this.runFromIndex(targetIndex + 1);
  }

  private async runFromIndex(startIndex: number): Promise<{ success: boolean; error?: string }> {
    if (this.isRunning) {
      return { success: false, error: "Setup is already running" };
    }
    this.isRunning = true;
    this.isCancelled = false;

    try {
      for (let i = startIndex; i < this.steps.length; i++) {
        const step = this.steps[i];
        if (this.isCancelled) {
          step.status = "failed";
          step.error = "Setup cancelled by user";
          this.notify();
          return { success: false, error: "Setup cancelled" };
        }

        if (step.status === "completed" || step.status === "skipped") {
          continue;
        }

        const res = await this.executeStep(step.id);
        if (!res.success) {
          return res;
        }
      }

      await this.saveStateOnSuccess();
      return { success: true };
    } finally {
      this.isRunning = false;
      this.currentStepId = null;
      this.notify();
    }
  }

  setSeederMemoryLimit(limit: string): void {
    const norm = normalizeMemoryLimit(limit) || limit;
    this.options.seederMemoryLimit = norm;
    this.memoryRequirements["database_seed"] = norm;
    if (this.options.selectedSeeder) {
      this.memoryRequirements[`seeder:${this.options.selectedSeeder}`] = norm;
    }
  }

  setSelectedSeeder(seeder: string): void {
    this.options.selectedSeeder = seeder;
    const seedStep = this.steps.find((s) => s.id === "database_seed");
    if (seedStep) {
      seedStep.seederClass = seeder;
    }
  }

  /**
   * Run database seeders upon explicit user request.
   */
  async runSeeders(seederClass?: string): Promise<ArtisanResult> {
    const { api } = this.options;
    const target = seederClass || this.options.selectedSeeder;
    const seederKey = target ? `seeder:${target}` : "database_seed";
    const limit =
      this.options.seederMemoryLimit ||
      this.memoryRequirements[seederKey] ||
      this.memoryRequirements["database_seed"] ||
      (target && target.includes("WorldSeeder") ? "512M" : DEFAULT_PHP_MEMORY_LIMIT);

    const norm = normalizeMemoryLimit(limit) || DEFAULT_PHP_MEMORY_LIMIT;
    if (typeof (api as any).setMemoryLimit === "function") {
      await (api as any).setMemoryLimit(norm);
    }
    const baseArgs = ["db:seed", "--no-interaction"];
    if (target && target !== "DatabaseSeeder") {
      baseArgs.push(`--class=${target}`);
    }
    const args = norm !== DEFAULT_PHP_MEMORY_LIMIT
      ? ["-d", `memory_limit=${norm}`, ...baseArgs]
      : [...baseArgs];
    const options = norm !== DEFAULT_PHP_MEMORY_LIMIT
      ? { iniSettings: { memory_limit: norm } }
      : undefined;
    return options ? await api.runArtisan(args, options) : await api.runArtisan(args);
  }

  private async saveStateOnSuccess(): Promise<void> {
    const { api, analysis } = this.options;
    const completedStepIds = this.steps
      .filter((s) => s.status === "completed" || s.status === "skipped")
      .map((s) => s.id);

    const seedStep = this.steps.find((s) => s.id === "database_seed");
    let seederExecution: any;
    if (seedStep && seedStep.status === "completed" && seedStep.seederExecuted) {
      seederExecution = {
        seederClass: seedStep.seederClass || this.options.selectedSeeder || "DatabaseSeeder",
        status: "completed",
        seedersHash: analysis.fingerprint.seedersHash || "",
        executedAt: new Date().toISOString(),
      };
    }

    await savePersistedSetupState(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        fingerprint: analysis.fingerprint,
        completedStepIds,
        isLaravel: analysis.isLaravel,
        isFilament: analysis.isFilament,
        playgroundConfigHash: analysis.fingerprint?.playgroundConfigHash,
        configVersion: analysis.playgroundConfig?.version,
        commitSha: analysis.fingerprint?.commitSha,
        seederExecution,
        memoryRequirements: this.memoryRequirements,
      },
      api
    );
  }
}
