export interface CommandArgument {
  name: string;
  description: string;
  isRequired: boolean;
  isArray: boolean;
  default?: unknown;
}

export interface CommandOption {
  name: string; // e.g. "--migration" or "--class"
  shortcut?: string; // e.g. "-m"
  description: string;
  acceptValue: boolean; // false for boolean flags, true for options with values
  isValueRequired: boolean;
  isMultiple: boolean;
  default?: unknown;
}

export interface ArtisanCommandDefinition {
  name: string; // e.g. "make:model"
  namespace: string; // e.g. "make", "migrate", "route", "general"
  description: string;
  help?: string;
  usage?: string[];
  arguments: CommandArgument[];
  options: CommandOption[];
  hidden?: boolean;
}

export interface ArtisanNamespaceGroup {
  namespace: string;
  title: string;
  commands: ArtisanCommandDefinition[];
}

export interface DestructiveInfo {
  isDestructive: boolean;
  reason?: string;
}

