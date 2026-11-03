import { describe, it, expect, vi } from "vitest";
import {
  areFingerprintsEqual,
  isSetupStateCurrent,
  getPersistedSetupState,
  savePersistedSetupState,
  clearPersistedSetupState,
} from "./setupPersistence";
import type { PersistedSetupState, ProjectAnalysis, ProjectFingerprint } from "./types";
import type { PlaygroundApi } from "../php/client";

describe("Setup State Persistence & Validation", () => {
  const sampleFingerprint: ProjectFingerprint = {
    composerJsonHash: "c001:50",
    composerLockHash: "c002:1200",
    packageJsonHash: "p001:30",
    packageLockHash: "p002:800",
    manifestHash: "m001:250",
    migrationsHash: "mig001:100",
  };

  const sampleAnalysis: ProjectAnalysis = {
    isLaravel: true,
    hasComposer: true,
    hasComposerLock: true,
    hasVendorAutoload: true,
    needsComposerInstall: false,
    hasPackageJson: true,
    hasPackageLock: true,
    hasNodeModules: true,
    needsNpmInstall: false,
    hasBuildScript: true,
    buildScript: "build",
    hasViteConfig: true,
    hasValidBuildManifest: true,
    needsBuild: false,
    hasEnv: true,
    hasEnvExample: true,
    hasAppKey: true,
    dbConnection: "sqlite",
    dbDatabase: "database/database.sqlite",
    isRemoteDatabase: false,
    hasSqliteDb: true,
    hasExistingDatabase: true,
    hasMigrations: true,
    migrationCount: 2,
    hasSeeders: false,
    availableSeeders: [],
    isFilament: false,
    needsFilamentAssets: false,
    summary: "Ready",
    detectedSetupSteps: [],
    fingerprint: sampleFingerprint,
  };

  const samplePersistedState: PersistedSetupState = {
    version: 1,
    updatedAt: "2026-10-29T10:00:00.000Z",
    fingerprint: sampleFingerprint,
    completedStepIds: [
      "import_files",
      "composer_install",
      "prepare_env",
      "database_setup",
      "database_migrate",
      "npm_install",
      "frontend_build",
      "prepare_preview",
    ],
    isLaravel: true,
    isFilament: false,
  };

  describe("areFingerprintsEqual", () => {
    it("returns true for identical fingerprints", () => {
      expect(areFingerprintsEqual(sampleFingerprint, { ...sampleFingerprint })).toBe(true);
    });

    it("returns false when any content hash differs", () => {
      const modified = { ...sampleFingerprint, composerJsonHash: "c999:55" };
      expect(areFingerprintsEqual(sampleFingerprint, modified)).toBe(false);

      const modifiedPkg = { ...sampleFingerprint, packageJsonHash: "p999:32" };
      expect(areFingerprintsEqual(sampleFingerprint, modifiedPkg)).toBe(false);

      const modifiedManifest = { ...sampleFingerprint, manifestHash: "m999:260" };
      expect(areFingerprintsEqual(sampleFingerprint, modifiedManifest)).toBe(false);

      const modifiedMigrations = { ...sampleFingerprint, migrationsHash: "mig999:110" };
      expect(areFingerprintsEqual(sampleFingerprint, modifiedMigrations)).toBe(false);
    });

    it("returns false if either fingerprint is undefined", () => {
      expect(areFingerprintsEqual(undefined, sampleFingerprint)).toBe(false);
      expect(areFingerprintsEqual(sampleFingerprint, undefined)).toBe(false);
    });
  });

  describe("isSetupStateCurrent", () => {
    it("returns true when project is fully prepared and fingerprint matches", () => {
      expect(isSetupStateCurrent(samplePersistedState, sampleAnalysis)).toBe(true);
    });

    it("returns false when Composer dependencies are missing", () => {
      const missingComposer = { ...sampleAnalysis, needsComposerInstall: true };
      expect(isSetupStateCurrent(samplePersistedState, missingComposer)).toBe(false);
    });

    it("returns false when npm dependencies are missing", () => {
      const missingNpm = { ...sampleAnalysis, needsNpmInstall: true };
      expect(isSetupStateCurrent(samplePersistedState, missingNpm)).toBe(false);
    });

    it("returns false when frontend build is missing", () => {
      const missingBuild = { ...sampleAnalysis, needsBuild: true };
      expect(isSetupStateCurrent(samplePersistedState, missingBuild)).toBe(false);
    });

    it("returns false when migrations exist but SQLite database file is missing", () => {
      const missingDb = { ...sampleAnalysis, hasSqliteDb: false };
      expect(isSetupStateCurrent(samplePersistedState, missingDb)).toBe(false);
    });

    it("returns false when fingerprint changed (e.g. new migration added)", () => {
      const alteredAnalysis = {
        ...sampleAnalysis,
        fingerprint: { ...sampleFingerprint, migrationsHash: "new_mig_hash:120" },
      };
      expect(isSetupStateCurrent(samplePersistedState, alteredAnalysis)).toBe(false);
    });

    it("returns false when seedersHash changed in fingerprint", () => {
      const alteredAnalysis = {
        ...sampleAnalysis,
        fingerprint: { ...sampleFingerprint, seedersHash: "new_seeders_hash:999" },
      };
      expect(isSetupStateCurrent(samplePersistedState, alteredAnalysis)).toBe(false);
    });

    it("persists and restores seeder execution metadata properly", async () => {
      const stateWithSeeder: PersistedSetupState = {
        ...samplePersistedState,
        seederExecution: {
          seederClass: "RoleSeeder",
          status: "completed",
          seedersHash: "seed_hash_abc",
          executedAt: "2026-10-29T12:00:00.000Z",
        },
      };

      const mockApi: Partial<PlaygroundApi> = {
        saveSetupState: vi.fn(async () => {}),
        getSetupState: vi.fn(async () => stateWithSeeder),
      };

      await savePersistedSetupState(stateWithSeeder, mockApi as PlaygroundApi);
      expect(mockApi.saveSetupState).toHaveBeenCalledWith(stateWithSeeder);

      const loaded = await getPersistedSetupState(mockApi as PlaygroundApi);
      expect(loaded?.seederExecution?.seederClass).toBe("RoleSeeder");
      expect(loaded?.seederExecution?.status).toBe("completed");
    });

    it("returns false when persisted state is null or wrong version", () => {
      expect(isSetupStateCurrent(null, sampleAnalysis)).toBe(false);
      expect(
        isSetupStateCurrent({ ...samplePersistedState, version: 2 as any }, sampleAnalysis)
      ).toBe(false);
    });
  });

  describe("API integration delegates", () => {
    it("delegates getSetupState to api when available", async () => {
      const mockApi: Partial<PlaygroundApi> = {
        getSetupState: vi.fn(async () => samplePersistedState),
      };
      const state = await getPersistedSetupState(mockApi as PlaygroundApi);
      expect(state).toEqual(samplePersistedState);
      expect(mockApi.getSetupState).toHaveBeenCalledTimes(1);
    });

    it("delegates saveSetupState to api when available", async () => {
      const mockApi: Partial<PlaygroundApi> = {
        saveSetupState: vi.fn(async () => { }),
      };
      await savePersistedSetupState(samplePersistedState, mockApi as PlaygroundApi);
      expect(mockApi.saveSetupState).toHaveBeenCalledWith(samplePersistedState);
    });

    it("delegates clearSetupState to api when available", async () => {
      const mockApi: Partial<PlaygroundApi> = {
        clearSetupState: vi.fn(async () => { }),
      };
      await clearPersistedSetupState(mockApi as PlaygroundApi);
      expect(mockApi.clearSetupState).toHaveBeenCalledTimes(1);
    });
  });
});
