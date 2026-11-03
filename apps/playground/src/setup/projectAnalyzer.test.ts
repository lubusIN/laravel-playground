import { describe, it, expect } from "vitest";
import { zipSync } from "fflate";
import {
  analyzeZipArchive,
  computeContentHash,
  isProbablyTopDirArchive,
  hasValidAppKey,
  composerHasPackage,
  generateProjectSummary,
  buildSetupStepDefinitions,
  parseEnvDatabaseConfig,
  resolveSqliteRelativePath,
  parseMigrationStatus,
} from "./projectAnalyzer";

describe("Project Analyzer & Requirement Detection", () => {
  describe("Utility & Helper Functions", () => {
    it("computes deterministic FNV-1a content hashes with length component", () => {
      const hash1 = computeContentHash("composer.json content");
      const hash2 = computeContentHash("composer.json content");
      const hashDiff = computeContentHash("different content");

      expect(hash1).toBe(hash2);
      expect(hash1).not.toBe(hashDiff);
      expect(hash1).toContain(":");
      expect(computeContentHash("")).toBe("");
      expect(computeContentHash(null)).toBe("");
    });

    it("detects single top-level directory wrapper in archives", () => {
      const nested = [
        "laravel-project/artisan",
        "laravel-project/composer.json",
        "laravel-project/app/Models/User.php",
      ];
      expect(isProbablyTopDirArchive(nested)).toBe("laravel-project");

      const flat = [
        "artisan",
        "composer.json",
        "app/Models/User.php",
      ];
      expect(isProbablyTopDirArchive(flat)).toBeNull();

      const mixed = [
        "laravel-project/artisan",
        "other-folder/composer.json",
      ];
      expect(isProbablyTopDirArchive(mixed)).toBeNull();
    });

    it("verifies valid APP_KEY presence", () => {
      expect(hasValidAppKey("APP_NAME=Laravel\nAPP_KEY=base64:AbCdEf1234567890\nAPP_ENV=local")).toBe(true);
      expect(hasValidAppKey('APP_KEY="base64:AbCdEf1234567890"')).toBe(true);
      expect(hasValidAppKey("APP_KEY=")).toBe(false);
      expect(hasValidAppKey("APP_KEY=123")).toBe(false);
      expect(hasValidAppKey("NO_KEY_HERE=test")).toBe(false);
    });

    it("detects packages in composer.json require or require-dev", () => {
      const composer = {
        require: {
          php: "^8.2",
          "laravel/framework": "^11.0",
          "filament/filament": "^3.2",
        },
        "require-dev": {
          pestphp: "^2.0",
        },
      };
      expect(composerHasPackage(composer, "laravel/framework")).toBe(true);
      expect(composerHasPackage(composer, /^filament\//)).toBe(true);
      expect(composerHasPackage(composer, "spatie/laravel-permission")).toBe(false);
    });

    it("parses database configuration from .env content correctly", () => {
      // Default sqlite
      const defaultConf = parseEnvDatabaseConfig(null);
      expect(defaultConf.connection).toBe("sqlite");
      expect(defaultConf.isRemote).toBe(false);
      expect(defaultConf.database).toBe("database/database.sqlite");

      // Explicit sqlite
      const sqliteConf = parseEnvDatabaseConfig("DB_CONNECTION=sqlite\nDB_DATABASE=/workspace/database/custom.sqlite");
      expect(sqliteConf.connection).toBe("sqlite");
      expect(sqliteConf.isRemote).toBe(false);
      expect(sqliteConf.database).toBe("/workspace/database/custom.sqlite");

      // Remote MySQL
      const mysqlConf = parseEnvDatabaseConfig("DB_CONNECTION=mysql\nDB_DATABASE=my_production_db\nDB_HOST=127.0.0.1");
      expect(mysqlConf.connection).toBe("mysql");
      expect(mysqlConf.isRemote).toBe(true);

      // Remote PostgreSQL
      const pgConf = parseEnvDatabaseConfig("DB_CONNECTION=pgsql\nDB_DATABASE=forge");
      expect(pgConf.connection).toBe("pgsql");
      expect(pgConf.isRemote).toBe(true);
    });

    it("resolves SQLite relative path within workspace", () => {
      expect(resolveSqliteRelativePath("database/database.sqlite")).toBe("database/database.sqlite");
      expect(resolveSqliteRelativePath("/workspace/database/database.sqlite")).toBe("database/database.sqlite");
      expect(resolveSqliteRelativePath("/var/www/app/database/test.sqlite")).toBe("database/test.sqlite");
      expect(resolveSqliteRelativePath("")).toBe("database/database.sqlite");
      expect(resolveSqliteRelativePath(null)).toBe("database/database.sqlite");
    });

    it("parses php artisan migrate:status output correctly across formats", () => {
      // Laravel 11 dot format with pending
      const l11Pending = `
        Migration ..................................................... Ran?
        0001_01_01_000000_create_users_table ........................... [Ran]
        2024_01_01_000000_create_posts_table ....................... [Pending]
      `;
      const res1 = parseMigrationStatus(l11Pending);
      expect(res1.canConnect).toBe(true);
      expect(res1.tableFound).toBe(true);
      expect(res1.ranCount).toBe(1);
      expect(res1.pendingCount).toBe(1);
      expect(res1.isUpToDate).toBe(false);
      expect(res1.pendingNames).toContain("2024_01_01_000000_create_posts_table");

      // Laravel 10 table format all ran
      const l10AllRan = `
+------+-------------------------------------------------------+-------+
| Ran? | Migration                                             | Batch |
+------+-------------------------------------------------------+-------+
| Yes  | 2014_10_12_000000_create_users_table                  | 1     |
| Yes  | 2014_10_12_100000_create_password_resets_table        | 1     |
+------+-------------------------------------------------------+-------+
      `;
      const res2 = parseMigrationStatus(l10AllRan);
      expect(res2.canConnect).toBe(true);
      expect(res2.tableFound).toBe(true);
      expect(res2.ranCount).toBe(2);
      expect(res2.pendingCount).toBe(0);
      expect(res2.isUpToDate).toBe(true);

      // Migration table not found
      const missingTable = "Migration table not found.";
      const res3 = parseMigrationStatus(missingTable);
      expect(res3.canConnect).toBe(true);
      expect(res3.tableFound).toBe(false);
      expect(res3.isUpToDate).toBe(false);

      // Connection error
      const connErr = "SQLSTATE[HY000] [2002] Connection refused";
      const res4 = parseMigrationStatus(connErr);
      expect(res4.canConnect).toBe(false);
      expect(res4.isUpToDate).toBe(false);
    });
  });

  describe("Scenario 1: Standard Laravel Project with Migrations", () => {
    it("detects required Composer install, database steps, npm install, and Vite build", async () => {
      const files: Record<string, Uint8Array> = {
        artisan: new TextEncoder().encode("#!/usr/bin/env php\n<?php"),
        "composer.json": new TextEncoder().encode(
          JSON.stringify({
            name: "test/laravel-app",
            require: { "laravel/framework": "^11.0" },
          })
        ),
        "database/migrations/2024_01_01_000000_create_users_table.php": new TextEncoder().encode("<?php"),
        "database/seeders/DatabaseSeeder.php": new TextEncoder().encode("<?php"),
        "package.json": new TextEncoder().encode(
          JSON.stringify({
            name: "test-app",
            scripts: { build: "vite build" },
            devDependencies: { vite: "^5.0.0" },
          })
        ),
        "vite.config.ts": new TextEncoder().encode("export default defineConfig({});"),
        ".env.example": new TextEncoder().encode("APP_NAME=Laravel\nAPP_KEY=\nDB_CONNECTION=sqlite"),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.isLaravel).toBe(true);
      expect(analysis.hasComposer).toBe(true);
      expect(analysis.hasVendorAutoload).toBe(false);
      expect(analysis.needsComposerInstall).toBe(true);

      // Database detections
      expect(analysis.dbConnection).toBe("sqlite");
      expect(analysis.isRemoteDatabase).toBe(false);
      expect(analysis.hasMigrations).toBe(true);
      expect(analysis.migrationCount).toBe(1);
      expect(analysis.hasSeeders).toBe(true);
      expect(analysis.availableSeeders).toContain("DatabaseSeeder");

      expect(analysis.hasPackageJson).toBe(true);
      expect(analysis.hasNodeModules).toBe(false);
      expect(analysis.needsNpmInstall).toBe(true);

      expect(analysis.hasBuildScript).toBe(true);
      expect(analysis.hasViteConfig).toBe(true);
      expect(analysis.hasValidBuildManifest).toBe(false);
      expect(analysis.needsBuild).toBe(true);

      expect(analysis.isFilament).toBe(false);
      expect(analysis.summary).toContain("Composer dependencies");
      expect(analysis.summary).toContain("database migrations");

      const stepIds = analysis.detectedSetupSteps.map((s) => s.id);
      expect(stepIds).toEqual([
        "import_files",
        "composer_install",
        "prepare_env",
        "database_setup",
        "database_migrate",
        "database_seed",
        "npm_install",
        "frontend_build",
        "prepare_preview",
      ]);
    });
  });

  describe("Scenario 2: Filament Application with Theme & Assets", () => {
    it("detects Filament tooling and plans Filament asset publishing", async () => {
      const files: Record<string, Uint8Array> = {
        artisan: new TextEncoder().encode("#!/usr/bin/env php"),
        "composer.json": new TextEncoder().encode(
          JSON.stringify({
            name: "test/filament-app",
            require: {
              "laravel/framework": "^11.0",
              "filament/filament": "^3.2",
            },
          })
        ),
        "package.json": new TextEncoder().encode(
          JSON.stringify({
            name: "filament-app",
            scripts: { build: "vite build" },
            dependencies: { tailwindcss: "^3.4.0" },
          })
        ),
        "vite.config.js": new TextEncoder().encode("export default {};"),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.isLaravel).toBe(true);
      expect(analysis.isFilament).toBe(true);
      expect(analysis.needsFilamentAssets).toBe(true);
      expect(analysis.summary).toContain("Filament");

      const stepIds = analysis.detectedSetupSteps.map((s) => s.id);
      expect(stepIds).toContain("filament_assets");
    });
  });

  describe("Scenario 3: Already Prepared Project (with vendor & build output)", () => {
    it("skips unnecessary installation and build steps", async () => {
      const files: Record<string, Uint8Array> = {
        artisan: new TextEncoder().encode("#!/usr/bin/env php"),
        "composer.json": new TextEncoder().encode(JSON.stringify({ name: "ready/app" })),
        "vendor/autoload.php": new TextEncoder().encode("<?php // autoload"),
        "package.json": new TextEncoder().encode(
          JSON.stringify({
            name: "ready-app",
            scripts: { build: "vite build" },
            dependencies: { vue: "^3.0.0" },
          })
        ),
        "node_modules/vue/package.json": new TextEncoder().encode("{}"),
        "public/build/manifest.json": new TextEncoder().encode(
          JSON.stringify({
            "resources/js/app.js": { file: "assets/app.js" },
          })
        ),
        ".env": new TextEncoder().encode("APP_KEY=base64:ValidKey12345678901234567890\nDB_CONNECTION=sqlite"),
        "database/database.sqlite": new Uint8Array([1, 2, 3, 4]),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.hasVendorAutoload).toBe(true);
      expect(analysis.needsComposerInstall).toBe(false);
      expect(analysis.hasNodeModules).toBe(true);
      expect(analysis.needsNpmInstall).toBe(false);
      expect(analysis.hasValidBuildManifest).toBe(true);
      expect(analysis.needsBuild).toBe(false);
      expect(analysis.hasExistingDatabase).toBe(true);
      expect(analysis.sqliteDbSize).toBe(4);

      expect(analysis.summary).toContain("Dependencies and frontend assets are already present");

      const stepIds = analysis.detectedSetupSteps.map((s) => s.id);
      expect(stepIds).not.toContain("composer_install");
      expect(stepIds).not.toContain("npm_install");
      expect(stepIds).not.toContain("frontend_build");
      expect(stepIds).toEqual(["import_files", "prepare_env", "database_setup", "prepare_preview"]);
    });
  });

  describe("Scenario 4: PHP-only Laravel Project (no frontend build)", () => {
    it("omits npm and build steps when package.json does not exist", async () => {
      const files: Record<string, Uint8Array> = {
        artisan: new TextEncoder().encode("#!/usr/bin/env php"),
        "composer.json": new TextEncoder().encode(
          JSON.stringify({
            name: "api/laravel-only",
            require: { "laravel/framework": "^11.0" },
          })
        ),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.isLaravel).toBe(true);
      expect(analysis.hasComposer).toBe(true);
      expect(analysis.needsComposerInstall).toBe(true);
      expect(analysis.hasPackageJson).toBe(false);
      expect(analysis.needsNpmInstall).toBe(false);
      expect(analysis.needsBuild).toBe(false);

      const stepIds = analysis.detectedSetupSteps.map((s) => s.id);
      expect(stepIds).not.toContain("npm_install");
      expect(stepIds).not.toContain("frontend_build");
      expect(stepIds).toEqual([
        "import_files",
        "composer_install",
        "prepare_env",
        "database_setup",
        "prepare_preview",
      ]);
    });
  });

  describe("Scenario 5: Remote Database Project (MySQL/Postgres)", () => {
    it("flags isRemoteDatabase and preserves configuration without forcing SQLite", async () => {
      const files: Record<string, Uint8Array> = {
        artisan: new TextEncoder().encode("#!/usr/bin/env php"),
        "composer.json": new TextEncoder().encode(
          JSON.stringify({
            name: "remote/db-app",
            require: { "laravel/framework": "^11.0" },
          })
        ),
        ".env": new TextEncoder().encode("APP_KEY=base64:Key12345678901234567890\nDB_CONNECTION=mysql\nDB_HOST=192.168.1.1\nDB_DATABASE=app_db"),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.isRemoteDatabase).toBe(true);
      expect(analysis.dbConnection).toBe("mysql");
      expect(analysis.dbDatabase).toBe("app_db");
    });
  });

  describe("Scenario 6: Nested Folder Archive Structure", () => {
    it("unwraps top-level project folder and detects requirements cleanly", async () => {
      const files: Record<string, Uint8Array> = {
        "my-cool-laravel/artisan": new TextEncoder().encode("#!/usr/bin/env php"),
        "my-cool-laravel/composer.json": new TextEncoder().encode(
          JSON.stringify({
            name: "nested/app",
            require: { "laravel/framework": "^11.0" },
          })
        ),
        "my-cool-laravel/package.json": new TextEncoder().encode(
          JSON.stringify({
            name: "nested-app",
            scripts: { build: "vite build" },
            devDependencies: { vite: "^5.0.0" },
          })
        ),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.isLaravel).toBe(true);
      expect(analysis.hasComposer).toBe(true);
      expect(analysis.hasPackageJson).toBe(true);
      expect(analysis.needsComposerInstall).toBe(true);
      expect(analysis.needsBuild).toBe(true);
    });
  });

  describe("Scenario 7: Database Seeder Detection and Ordering", () => {
    it("discovers all seeders, places DatabaseSeeder first, and calculates seedersHash", async () => {
      const files: Record<string, Uint8Array> = {
        artisan: new TextEncoder().encode("#!/usr/bin/env php"),
        "composer.json": new TextEncoder().encode(
          JSON.stringify({
            name: "test/seeder-app",
            require: { "laravel/framework": "^11.0" },
          })
        ),
        "database/seeders/UserSeeder.php": new TextEncoder().encode("<?php class UserSeeder {}"),
        "database/seeders/DatabaseSeeder.php": new TextEncoder().encode("<?php class DatabaseSeeder {}"),
        "database/seeders/RoleSeeder.php": new TextEncoder().encode("<?php class RoleSeeder {}"),
        "database/seeders/PermissionSeeder.php": new TextEncoder().encode("<?php class PermissionSeeder {}"),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.hasSeeders).toBe(true);
      expect(analysis.availableSeeders).toEqual([
        "DatabaseSeeder",
        "PermissionSeeder",
        "RoleSeeder",
        "UserSeeder",
      ]);
      expect(analysis.fingerprint.seedersHash).toBeTruthy();

      const stepIds = analysis.detectedSetupSteps.map((s) => s.id);
      expect(stepIds).toContain("database_seed");
    });

    it("handles projects without any seeders", async () => {
      const files: Record<string, Uint8Array> = {
        artisan: new TextEncoder().encode("#!/usr/bin/env php"),
        "composer.json": new TextEncoder().encode(
          JSON.stringify({
            name: "test/no-seeder-app",
            require: { "laravel/framework": "^11.0" },
          })
        ),
      };

      const zip = zipSync(files);
      const analysis = await analyzeZipArchive(zip);

      expect(analysis.hasSeeders).toBe(false);
      expect(analysis.availableSeeders).toEqual([]);
      const stepIds = analysis.detectedSetupSteps.map((s) => s.id);
      expect(stepIds).not.toContain("database_seed");
    });
  });
});
