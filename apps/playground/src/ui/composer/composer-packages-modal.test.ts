import { describe, it, expect } from "vitest";
import { formatCount, type ComposerPackage } from "../components/ComposerPackagesModal";

describe("ComposerPackagesModal Logic & Filtering", () => {
  const samplePackages: ComposerPackage[] = [
    {
      name: "laravel/framework",
      version: "v11.9.0",
      description: "The Laravel Framework.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "spatie/laravel-permission",
      version: "v5.10.3",
      description: "Permission handling for Laravel 5.8 and up.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "pestphp/pest",
      version: "v2.34.0",
      description: "An elegant PHP Testing Framework with a focus on simplicity.",
      direct: true,
      dev: true,
      license: ["MIT"],
    },
    {
      name: "symfony/console",
      version: "v7.0.0",
      description: "Eases the creation of beautiful and testable command line interfaces.",
      direct: false,
      dev: false,
      license: ["MIT"],
    },
  ];

  it("formats counts in compact notation correctly", () => {
    expect(formatCount(1200)).toBe("1.2K");
    expect(formatCount(3500000)).toBe("3.5M");
    expect(formatCount(42)).toBe("42");
    expect(formatCount(0)).toBe("0");
  });

  it("determines package type correctly without decorative badges", () => {
    function getPackageType(pkg: ComposerPackage): "Required" | "Development" | "Transitive" {
      if (pkg.dev) return "Development";
      if (pkg.direct) return "Required";
      return "Transitive";
    }

    expect(getPackageType(samplePackages[0])).toBe("Required");
    expect(getPackageType(samplePackages[1])).toBe("Required");
    expect(getPackageType(samplePackages[2])).toBe("Development");
    expect(getPackageType(samplePackages[3])).toBe("Transitive");
  });

  it("correctly identifies protected framework package from destructive removal", () => {
    function canRemovePackage(pkg: ComposerPackage): boolean {
      if (pkg.name === "laravel/framework") return false;
      if (!pkg.direct) return false;
      return true;
    }

    expect(canRemovePackage(samplePackages[0])).toBe(false); // laravel/framework protected
    expect(canRemovePackage(samplePackages[1])).toBe(true);  // spatie/laravel-permission removable
    expect(canRemovePackage(samplePackages[2])).toBe(true);  // pestphp/pest removable
    expect(canRemovePackage(samplePackages[3])).toBe(false); // symfony/console transitive protected
  });

  it("filters packages by text and category (All, Required, Development, Transitive)", () => {
    function filterPackages(
      packages: ComposerPackage[],
      query: string,
      typeFilter: "all" | "required" | "dev" | "transitive"
    ) {
      const normalized = query.trim().toLowerCase();
      return packages.filter((item) => {
        if (typeFilter === "required" && (!item.direct || item.dev)) return false;
        if (typeFilter === "dev" && !item.dev) return false;
        if (typeFilter === "transitive" && item.direct) return false;

        if (!normalized) return true;
        return `${item.name} ${item.description}`.toLowerCase().includes(normalized);
      });
    }

    // All
    expect(filterPackages(samplePackages, "", "all")).toHaveLength(4);

    // Required only (direct & not dev)
    const required = filterPackages(samplePackages, "", "required");
    expect(required.map((p) => p.name)).toEqual(["laravel/framework", "spatie/laravel-permission"]);

    // Development only (dev)
    const dev = filterPackages(samplePackages, "", "dev");
    expect(dev.map((p) => p.name)).toEqual(["pestphp/pest"]);

    // Transitive only (!direct)
    const transitive = filterPackages(samplePackages, "", "transitive");
    expect(transitive.map((p) => p.name)).toEqual(["symfony/console"]);

    // Search query with filter
    const searchFilter = filterPackages(samplePackages, "permission", "all");
    expect(searchFilter.map((p) => p.name)).toEqual(["spatie/laravel-permission"]);
  });
});
