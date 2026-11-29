import type { MemoryDiagnostic } from "../php/memoryDiagnostics";
import type { ProjectPhpCompatibilityResult } from "../php/phpVersionCompatibility";
import type { ConfiguredSetupStep, PlaygroundConfigV1 } from "./playgroundConfig";

export type SetupStepStatus = "pending" | "running" | "completed" | "failed" | "skipped";

export interface SetupStep {
  id: string;
  label: string;
  description?: string;
  status: SetupStepStatus;
  error?: string;
  logs?: string[];
  startedAt?: number;
  finishedAt?: number;
  configStep?: ConfiguredSetupStep;
  // Database metadata
  databaseSnapshotCreated?: boolean;
  pendingMigrationsCount?: number;
  // Seeder & Memory metadata
  seederClass?: string;
  seederExecuted?: boolean;
  seederMemoryExhausted?: boolean;
  memoryLimitTooLow?: boolean;
  wasmCapacityExceeded?: boolean;
  recommendedMemoryLimit?: string;
  effectiveMemoryLimit?: string;
  memoryRetryCount?: number;
  memoryDiagnostic?: MemoryDiagnostic;
  seederSnapshotCreated?: boolean;
  diagnostic?: MemoryDiagnostic;
}

export interface SetupStepDefinition {
  id: string;
  label: string;
  description?: string;
  required?: boolean;
  configStep?: ConfiguredSetupStep;
}

export interface ProjectFingerprint {
  composerJsonHash?: string;
  composerLockHash?: string;
  packageJsonHash?: string;
  packageLockHash?: string;
  manifestHash?: string;
  migrationsHash?: string;
  seedersHash?: string;
  playgroundConfigHash?: string;
  commitSha?: string;
}

export interface ProjectAnalysis {
  isLaravel: boolean;
  hasComposer: boolean;
  hasComposerLock: boolean;
  hasVendorAutoload: boolean;
  needsComposerInstall: boolean;

  hasPackageJson: boolean;
  hasPackageLock: boolean;
  hasNodeModules: boolean;
  needsNpmInstall: boolean;

  hasBuildScript: boolean;
  buildScript: string | null;
  hasViteConfig: boolean;
  hasValidBuildManifest: boolean;
  needsBuild: boolean;

  hasEnv: boolean;
  hasEnvExample: boolean;
  hasAppKey: boolean;

  // Database detection
  dbConnection: string;
  dbDatabase: string;
  isRemoteDatabase: boolean;
  hasSqliteDb: boolean;
  sqliteDbSize?: number;
  hasExistingDatabase: boolean;
  hasMigrations: boolean;
  migrationCount: number;
  hasSeeders: boolean;
  availableSeeders: string[];

  isFilament: boolean;
  needsFilamentAssets: boolean;

  phpCompatibility?: ProjectPhpCompatibilityResult;
  targetPhpVersion?: "8.3" | "8.4";

  playgroundConfig?: PlaygroundConfigV1 | null;
  playgroundConfigSource?: string | null;
  playgroundConfigError?: string | null;

  summary: string;
  detectedSetupSteps: SetupStepDefinition[];
  fingerprint: ProjectFingerprint;
}

export interface SeederExecutionRecord {
  seederClass: string;
  status: "completed" | "failed";
  seedersHash: string;
  executedAt: string;
  dbSize?: number;
}

export interface PersistedSetupState {
  version: 1;
  updatedAt: string;
  fingerprint: ProjectFingerprint;
  completedStepIds: string[];
  isLaravel: boolean;
  isFilament: boolean;
  playgroundConfigHash?: string;
  configVersion?: number;
  commitSha?: string;
  seederExecution?: SeederExecutionRecord;
  memoryRequirements?: Record<string, string>;
}
