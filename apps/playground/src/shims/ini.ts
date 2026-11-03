type IniObject = Record<string, any>;

const { hasOwnProperty } = Object.prototype;

function splitSections(str: string, separator: string): string[] {
  let lastMatchIndex = 0;
  let lastSeparatorIndex = 0;
  let nextIndex = 0;
  const sections: string[] = [];

  do {
    nextIndex = str.indexOf(separator, lastMatchIndex);

    if (nextIndex !== -1) {
      lastMatchIndex = nextIndex + separator.length;

      if (nextIndex > 0 && str[nextIndex - 1] === "\\") continue;

      sections.push(str.slice(lastSeparatorIndex, nextIndex));
      lastSeparatorIndex = nextIndex + separator.length;
    }
  } while (nextIndex !== -1);

  sections.push(str.slice(lastSeparatorIndex));
  return sections;
}

function isQuoted(val: string): boolean {
  return (val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"));
}

function safe(val: any): string {
  if (
    typeof val !== "string" ||
    /[=\r\n]/.test(val) ||
    /^\[/.test(val) ||
    (val.length > 1 && isQuoted(val)) ||
    val !== val.trim()
  ) {
    return JSON.stringify(String(val));
  }
  return val.split(";").join("\\;").split("#").join("\\#");
}

function unsafe(val: any): any {
  let out = String(val ?? "").trim();
  if (isQuoted(out)) {
    if (out.charAt(0) === "'") out = out.slice(1, -1);
    try {
      return JSON.parse(out);
    } catch {
      return out;
    }
  }

  let esc = false;
  let unesc = "";
  for (let i = 0; i < out.length; i++) {
    const c = out.charAt(i);
    if (esc) {
      if ("\\;#".includes(c)) unesc += c;
      else unesc += "\\" + c;
      esc = false;
    } else if (";#".includes(c)) {
      break;
    } else if (c === "\\") {
      esc = true;
    } else {
      unesc += c;
    }
  }
  if (esc) unesc += "\\";
  return unesc.trim();
}

function encode(obj: IniObject, opt: any = {}): string {
  if (typeof opt === "string") opt = { section: opt };
  opt.align = opt.align === true;
  opt.newline = opt.newline === true;
  opt.sort = opt.sort === true;
  opt.whitespace = opt.whitespace === true || opt.align === true;
  opt.bracketedArray = opt.bracketedArray !== false;

  const eol = "\n";
  const separator = opt.whitespace ? " = " : "=";
  const children: string[] = [];

  const keys = opt.sort ? Object.keys(obj).sort() : Object.keys(obj);

  let padToChars = 0;
  if (opt.align) {
    const candidate = keys
      .filter((k) => obj[k] === null || Array.isArray(obj[k]) || typeof obj[k] !== "object")
      .map((k) => (Array.isArray(obj[k]) ? `${k}[]` : k))
      .concat([""])
      .reduce((a, b) => (safe(a).length >= safe(b).length ? a : b));
    padToChars = safe(candidate).length;
  }

  let out = "";
  const arraySuffix = opt.bracketedArray ? "[]" : "";

  for (const k of keys) {
    const val = obj[k];
    if (val && Array.isArray(val)) {
      for (const item of val) {
        out += safe(`${k}${arraySuffix}`).padEnd(padToChars, " ") + separator + safe(item) + eol;
      }
    } else if (val && typeof val === "object") {
      children.push(k);
    } else {
      out += safe(k).padEnd(padToChars, " ") + separator + safe(val) + eol;
    }
  }

  if (opt.section && out.length) {
    out = "[" + safe(opt.section) + "]" + (opt.newline ? eol + eol : eol) + out;
  }

  for (const k of children) {
    const nk = splitSections(k, ".").join("\\.");
    const section = (opt.section ? opt.section + "." : "") + nk;
    const child = encode(obj[k], { ...opt, section });
    if (out.length && child.length) out += eol;
    out += child;
  }

  return out;
}

function decode(str: string, opt: any = {}): any {
  opt.bracketedArray = opt.bracketedArray !== false;
  const out: any = Object.create(null);
  let p: any = out;
  let section: string | null = null;
  const re = /^\[([^\]]*)\]\s*$|^([^=]+)(=(.*))?$/i;
  const lines = str.split(/[\r\n]+/g);
  const duplicates: Record<string, number> = {};

  for (const line of lines) {
    if (!line || /^\s*[;#]/.test(line) || /^\s*$/.test(line)) continue;
    const match = line.match(re);
    if (!match) continue;
    if (match[1] !== undefined) {
      section = unsafe(match[1]);
      if (section === "__proto__") {
        p = Object.create(null);
        continue;
      }
      if (section !== null) {
        p = out[section] = out[section] || Object.create(null);
      }
      continue;
    }

    const keyRaw = unsafe(match[2]);
    let isArray: boolean;
    if (opt.bracketedArray) {
      isArray = keyRaw.length > 2 && keyRaw.slice(-2) === "[]";
    } else {
      duplicates[keyRaw] = (duplicates[keyRaw] || 0) + 1;
      isArray = duplicates[keyRaw] > 1;
    }
    const key = isArray ? keyRaw.slice(0, -2) : keyRaw;
    if (key === "__proto__") continue;

    const valueRaw = match[3] ? unsafe(match[4]) : true;
    const value =
      valueRaw === "true" || valueRaw === "false" || valueRaw === "null" ? JSON.parse(valueRaw) : valueRaw;

    if (isArray) {
      if (!hasOwnProperty.call(p, key)) p[key] = [];
      else if (!Array.isArray(p[key])) p[key] = [p[key]];
    }

    if (Array.isArray(p[key])) p[key].push(value);
    else p[key] = value;
  }

  const remove: string[] = [];
  for (const k of Object.keys(out)) {
    if (!hasOwnProperty.call(out, k) || typeof out[k] !== "object" || Array.isArray(out[k])) continue;
    const parts = splitSections(k, ".");
    p = out;
    const l = parts.pop();
    if (!l) continue;
    const nl = l.replace(/\\\./g, ".");
    for (const part of parts) {
      if (part === "__proto__") continue;
      if (!hasOwnProperty.call(p, part) || typeof p[part] !== "object") p[part] = Object.create(null);
      p = p[part];
    }
    if (p === out && nl === l) continue;
    p[nl] = out[k];
    remove.push(k);
  }
  for (const del of remove) delete out[del];

  return out;
}

export const parse = decode;
export const stringify = encode;

export default { parse, stringify, decode, encode, safe, unsafe };
