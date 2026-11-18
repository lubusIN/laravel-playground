import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  parseArtisanListJson,
  parseArtisanHelpJson,
  filterCommands,
  groupCommandsByNamespace,
  buildArtisanCommandLine,
  isDestructiveCommand,
  discoverArtisanCommands,
  invalidateCommandCache
} from "./artisanDiscoveryService";
import type { ArtisanCommandDefinition } from "./types";
import { ArtisanCommandExplorer } from "../components/ArtisanCommandExplorer";
import { Terminal } from "../components/Terminal";
import type { PlaygroundApi, ArtisanResult } from "../../php/client";

const sampleListJson = JSON.stringify({
  application: { name: "Laravel Framework", version: "12.0.0" },
  commands: [
    {
      name: "_complete",
      description: "Internal command",
      definition: { arguments: [], options: {} },
      hidden: true
    },
    {
      name: "about",
      description: "Display basic information about your application",
      definition: {
        arguments: [],
        options: {
          only: {
            name: "--only",
            shortcut: "",
            accept_value: true,
            is_value_required: false,
            is_multiple: false,
            description: "The section to display",
            default: null
          },
          json: {
            name: "--json",
            shortcut: "",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Output the information as JSON",
            default: false
          }
        }
      },
      hidden: false
    },
    {
      name: "make:model",
      description: "Create a new Eloquent model class",
      definition: {
        arguments: {
          name: {
            name: "name",
            is_required: true,
            is_array: false,
            description: "The name of the model",
            default: null
          }
        },
        options: {
          migration: {
            name: "--migration",
            shortcut: "-m",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Create a new migration file for the model",
            default: false
          },
          factory: {
            name: "--factory",
            shortcut: "-f",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Create a new factory for the model",
            default: false
          },
          controller: {
            name: "--controller",
            shortcut: "-c",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Create a new controller for the model",
            default: false
          }
        }
      },
      hidden: false
    },
    {
      name: "make:controller",
      description: "Create a new controller class",
      definition: {
        arguments: {
          name: {
            name: "name",
            is_required: true,
            is_array: false,
            description: "The name of the controller",
            default: null
          }
        },
        options: {
          resource: {
            name: "--resource",
            shortcut: "-r",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Exclude the create and edit methods from the controller",
            default: false
          }
        }
      },
      hidden: false
    },
    {
      name: "migrate",
      description: "Run the database migrations",
      definition: {
        arguments: [],
        options: {
          database: {
            name: "--database",
            shortcut: "",
            accept_value: true,
            is_value_required: false,
            is_multiple: false,
            description: "The database connection to use",
            default: null
          },
          seed: {
            name: "--seed",
            shortcut: "",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Indicates if the seed task should be re-run",
            default: false
          }
        }
      },
      hidden: false
    },
    {
      name: "migrate:fresh",
      description: "Drop all tables and re-run all migrations",
      definition: {
        arguments: [],
        options: {
          seed: {
            name: "--seed",
            shortcut: "",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Seed the database after migrating",
            default: false
          }
        }
      },
      hidden: false
    },
    {
      name: "route:list",
      description: "List all registered routes",
      definition: {
        arguments: [],
        options: {
          method: {
            name: "--method",
            shortcut: "",
            accept_value: true,
            is_value_required: false,
            is_multiple: false,
            description: "Filter routes by method",
            default: null
          }
        }
      },
      hidden: false
    },
    {
      name: "filament:resource",
      description: "Create a new Filament resource class",
      definition: {
        arguments: {
          name: {
            name: "name",
            is_required: true,
            is_array: false,
            description: "The name of the resource",
            default: null
          }
        },
        options: {
          generate: {
            name: "--generate",
            shortcut: "-G",
            accept_value: false,
            is_value_required: false,
            is_multiple: false,
            description: "Generate form fields and table columns from database",
            default: false
          }
        }
      },
      hidden: false
    }
  ]
});

describe("Artisan Command Explorer V1", () => {
  beforeEach(() => {
    invalidateCommandCache();
  });

  describe("1. Command Metadata Discovery & JSON Parsing", () => {
    it("parses artisan list JSON and filters out internal hidden commands", () => {
      const commands = parseArtisanListJson(sampleListJson);

      expect(commands.length).toBe(7);
      expect(commands.some((c) => c.name === "_complete")).toBe(false);
      expect(commands.some((c) => c.name === "make:model")).toBe(true);
      expect(commands.some((c) => c.name === "filament:resource")).toBe(true);
    });

    it("correctly identifies command arguments and options with flags", () => {
      const commands = parseArtisanListJson(sampleListJson);
      const makeModel = commands.find((c) => c.name === "make:model");

      expect(makeModel).toBeDefined();
      expect(makeModel?.arguments.length).toBe(1);
      expect(makeModel?.arguments[0].name).toBe("name");
      expect(makeModel?.arguments[0].isRequired).toBe(true);

      expect(makeModel?.options.some((o) => o.name === "--migration" && o.acceptValue === false)).toBe(true);
      expect(makeModel?.options.some((o) => o.name === "--factory" && o.shortcut === "-f")).toBe(true);
    });

    it("parses single command help JSON format accurately", () => {
      const helpJson = JSON.stringify({
        name: "db:seed",
        description: "Seed the database with records",
        definition: {
          arguments: [],
          options: {
            class: {
              name: "--class",
              shortcut: "",
              accept_value: true,
              is_value_required: true,
              is_multiple: false,
              description: "The class name of the root seeder",
              default: "DatabaseSeeder"
            }
          }
        }
      });

      const parsed = parseArtisanHelpJson(helpJson);
      expect(parsed).not.toBeNull();
      expect(parsed?.name).toBe("db:seed");
      expect(parsed?.options[0].name).toBe("--class");
      expect(parsed?.options[0].acceptValue).toBe(true);
      expect(parsed?.options[0].default).toBe("DatabaseSeeder");
    });
  });

  describe("2. Command Grouping and Search Filtering", () => {
    it("groups commands by namespace and provides clean title categories", () => {
      const commands = parseArtisanListJson(sampleListJson);
      const groups = groupCommandsByNamespace(commands);

      const makeGroup = groups.find((g) => g.namespace === "make");
      expect(makeGroup).toBeDefined();
      expect(makeGroup?.title).toBe("GENERATORS");
      expect(makeGroup?.commands.length).toBe(2);

      const migrateGroup = groups.find((g) => g.namespace === "migrate");
      expect(migrateGroup).toBeDefined();
      expect(migrateGroup?.title).toBe("MIGRATIONS");
      expect(migrateGroup?.commands.length).toBe(2);

      const filamentGroup = groups.find((g) => g.namespace === "filament");
      expect(filamentGroup).toBeDefined();
      expect(filamentGroup?.commands.length).toBe(1);
    });

    it("filters commands by command name or description", () => {
      const commands = parseArtisanListJson(sampleListJson);

      const nameFiltered = filterCommands(commands, "model");
      expect(nameFiltered.length).toBe(1);
      expect(nameFiltered[0].name).toBe("make:model");

      const descFiltered = filterCommands(commands, "database");
      expect(descFiltered.some((c) => c.name === "migrate")).toBe(true);

      const all = filterCommands(commands, "");
      expect(all.length).toBe(commands.length);
    });
  });

  describe("3. Command Line Builder & Shell Argument Serialization", () => {
    it("builds clean command line for positional arguments", () => {
      const commands = parseArtisanListJson(sampleListJson);
      const makeModel = commands.find((c) => c.name === "make:model")!;

      const cmdLine = buildArtisanCommandLine(
        makeModel,
        { name: "Post" },
        {}
      );

      expect(cmdLine).toBe("php artisan make:model Post");
    });

    it("safely quotes arguments and option values containing spaces", () => {
      const commands = parseArtisanListJson(sampleListJson);
      const makeModel = commands.find((c) => c.name === "make:model")!;

      const cmdLine = buildArtisanCommandLine(
        makeModel,
        { name: "User Account" },
        {}
      );

      expect(cmdLine).toBe('php artisan make:model "User Account"');
    });

    it("includes boolean flags when toggled on", () => {
      const commands = parseArtisanListJson(sampleListJson);
      const makeModel = commands.find((c) => c.name === "make:model")!;

      const cmdLine = buildArtisanCommandLine(
        makeModel,
        { name: "Post" },
        { "--migration": true, "--factory": true, "--controller": false }
      );

      expect(cmdLine).toBe("php artisan make:model Post --migration --factory");
    });

    it("serializes options with values correctly", () => {
      const commands = parseArtisanListJson(sampleListJson);
      const migrate = commands.find((c) => c.name === "migrate")!;

      const cmdLine = buildArtisanCommandLine(
        migrate,
        {},
        { "--database": "sqlite_testing", "--seed": true }
      );

      expect(cmdLine).toBe("php artisan migrate --database=sqlite_testing --seed");
    });
  });

  describe("4. Destructive Command Safety & Confirmation", () => {
    it("identifies known destructive commands with clear explanations", () => {
      const commands = parseArtisanListJson(sampleListJson);
      const migrateFresh = commands.find((c) => c.name === "migrate:fresh")!;
      const makeModel = commands.find((c) => c.name === "make:model")!;

      const freshInfo = isDestructiveCommand(migrateFresh);
      expect(freshInfo.isDestructive).toBe(true);
      expect(freshInfo.reason).toContain("Drops all database tables");

      const makeInfo = isDestructiveCommand(makeModel);
      expect(makeInfo.isDestructive).toBe(false);
    });

    it("flags custom commands containing wipe or drop keywords", () => {
      const customWipe: ArtisanCommandDefinition = {
        name: "tenant:wipe",
        namespace: "tenant",
        description: "Wipe tenant database",
        arguments: [],
        options: []
      };

      const info = isDestructiveCommand(customWipe);
      expect(info.isDestructive).toBe(true);
    });
  });

  describe("5. Project Caching & Isolation", () => {
    it("caches command discovery per project and invalidates on request", async () => {
      const mockApi: Partial<PlaygroundApi> = {
        runArtisan: vi.fn().mockResolvedValue({
          exitCode: 0,
          stdout: sampleListJson,
          stderr: ""
        } as ArtisanResult)
      };

      // First call fetches from API
      const res1 = await discoverArtisanCommands(mockApi as PlaygroundApi, "proj-1");
      expect(res1.length).toBe(7);
      expect(mockApi.runArtisan).toHaveBeenCalledTimes(1);

      // Second call uses cache
      const res2 = await discoverArtisanCommands(mockApi as PlaygroundApi, "proj-1");
      expect(res2.length).toBe(7);
      expect(mockApi.runArtisan).toHaveBeenCalledTimes(1);

      // Different project calls API
      await discoverArtisanCommands(mockApi as PlaygroundApi, "proj-2");
      expect(mockApi.runArtisan).toHaveBeenCalledTimes(2);

      // Invalidation clears project cache
      invalidateCommandCache("proj-1");
      await discoverArtisanCommands(mockApi as PlaygroundApi, "proj-1");
      expect(mockApi.runArtisan).toHaveBeenCalledTimes(3);
    });
  });

  describe("6. UI Integration & Explorer Experience", () => {
    it("renders ArtisanCommandExplorer with refined navigation, compact option rows, persistent preview, and validation", async () => {
      const mockApi: Partial<PlaygroundApi> = {
        runArtisan: vi.fn().mockResolvedValue({
          exitCode: 0,
          stdout: sampleListJson,
          stderr: ""
        } as ArtisanResult)
      };

      const parsedCommands = parseArtisanListJson(sampleListJson);
      const onRunCommand = vi.fn();
      const onClose = vi.fn();

      const html = renderToString(
        React.createElement(ArtisanCommandExplorer, {
          api: mockApi as PlaygroundApi,
          projectId: "test-proj",
          initialCommands: parsedCommands,
          onRunCommand,
          onClose
        })
      );

      // 1. Navigation: ← Artisan Command Explorer on left, Refresh on right, NO separate Terminal button
      expect(html).toContain("Artisan Command Explorer");
      expect(html).toContain("Back to Terminal");
      expect(html).toContain("Refresh");
      // Header does not have separate "Terminal" button text
      expect(html).not.toMatch(/<button[^>]*>Terminal<\/button>/);

      // 2. Command list styling: 13px font-semibold JetBrains Mono, 12px Inter, 2.5 padding, selected red left border
      expect(html).toContain("text-[13px] font-semibold leading-snug");
      expect(html).toContain("text-[12px] font-normal text-[#6B6B6B] line-clamp-2");
      expect(html).toContain("bg-[#F5F5F5] border-l-2 border-l-[#FF2D20]");

      // 3. Compact options: boolean flags as clean checkbox rows (no card borders/backgrounds)
      expect(html).toContain("--migration");
      expect(html).toContain("--factory");
      expect(html).toContain("type=\"checkbox\"");
      // Should NOT contain bordered card wrappers around each option
      expect(html).not.toContain("bg-white rounded-lg border border-[#E5E5E5] p-2.5");

      // 4. Arguments: *required indication
      expect(html).toContain("*required");

      // 5. Persistent command preview above execution button
      expect(html).toContain("Command Preview");
      expect(html).toContain("php artisan make:model");

      // 6. Validation: Run in Terminal is disabled because required argument 'name' is empty
      expect(html).toContain("disabled=\"\"");
      expect(html).toContain("Fill required arguments to run");

      // 7. Footer: Redundant Cancel button removed, Run in Terminal is primary red action
      expect(html).toContain("Run in Terminal");
      expect(html).toContain("bg-[#FF2D20]");
      expect(html).toContain("h-[38px]");
      expect(html).not.toMatch(/<button[^>]*>Cancel<\/button>/);
    });

    it("renders Terminal with Browse Commands in header only, and completely removes Examples row", () => {
      const mockApi: Partial<PlaygroundApi> = {
        readText: vi.fn().mockRejectedValue(new Error("File not found")),
        runArtisan: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" } as ArtisanResult)
      };

      const html = renderToString(
        React.createElement(Terminal, {
          api: mockApi as PlaygroundApi,
          onAfterRun: vi.fn(),
          onClose: vi.fn()
        })
      );

      // Browse Commands appears in header
      expect(html).toContain("Browse Commands");
      expect(html).toContain("Terminal");
      expect(html).toContain("Clear");

      // Count occurrences of "Browse Commands" — must appear exactly once!
      const matches = html.match(/Browse Commands/g);
      expect(matches?.length).toBe(1);

      // Examples row is completely removed
      expect(html).not.toContain("Examples:");
      expect(html).not.toContain("composer install");
      expect(html).not.toContain("php -v");
      expect(html).not.toContain("php artisan route:list");
    });
  });
});
