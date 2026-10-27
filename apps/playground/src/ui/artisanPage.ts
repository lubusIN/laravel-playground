export type ArtisanPageCommand = {
  name: string;
  description?: string;
  signature?: string;
  synopsis?: string;
  options?: Array<{ name: string; description?: string }>;
};

type AnyRecord = Record<string, unknown>;

function isRecord(v: unknown): v is AnyRecord {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function toCommand(entry: unknown): ArtisanPageCommand | null {
  if (typeof entry === "string") return { name: entry };
  if (!isRecord(entry)) return null;
  const name = typeof entry.name === "string" ? entry.name : typeof entry.command === "string" ? entry.command : null;
  if (!name) return null;
  const options: ArtisanPageCommand["options"] = Array.isArray(entry.options)
    ? entry.options
        .map((o) => {
          if (!isRecord(o)) return null;
          const optName = typeof o.name === "string" ? o.name : typeof o.option === "string" ? o.option : null;
          if (!optName) return null;
          return { name: optName, description: typeof o.description === "string" ? o.description : undefined };
        })
        .filter(Boolean) as any
    : undefined;
  return {
    name,
    description: typeof entry.description === "string" ? entry.description : undefined,
    signature: typeof entry.signature === "string" ? entry.signature : undefined,
    synopsis: typeof entry.synopsis === "string" ? entry.synopsis : undefined,
    options
  };
}

export async function fetchArtisanPageCommands(version = "12.x"): Promise<ArtisanPageCommand[]> {
  const localUrl = `/artisan-page-${encodeURIComponent(version)}.json`;
  const remoteUrl = `https://artisan.page/api/${encodeURIComponent(version)}`;

  const urls = import.meta.env.DEV
    ? [`/__artisan_page__/${encodeURIComponent(version)}`, localUrl, remoteUrl]
    : [localUrl, remoteUrl];

  let lastErr: unknown = null;
  let json: unknown = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "force-cache" });
      if (!res.ok) throw new Error(`${url} failed: ${res.status}`);
      json = (await res.json()) as unknown;
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
    }
  }

  if (lastErr) throw lastErr;

  if (Array.isArray(json)) {
    return json.map(toCommand).filter(Boolean) as ArtisanPageCommand[];
  }

  if (isRecord(json)) {
    const candidates = [
      json.commands,
      json.data,
      json.items
    ];
    for (const c of candidates) {
      if (Array.isArray(c)) return c.map(toCommand).filter(Boolean) as ArtisanPageCommand[];
    }
    // Map of commandName => details
    const asMapEntries = Object.entries(json).map(([key, val]) =>
      isRecord(val) ? toCommand({ name: key, ...val }) : toCommand(key)
    );
    const parsed = asMapEntries.filter(Boolean) as ArtisanPageCommand[];
    if (parsed.length) return parsed;
  }

  throw new Error("artisan.page API returned an unknown shape");
}
