import sys
from pathlib import Path

directory = Path(sys.argv[1])
updates = {}
for name in ['list', 'slist']:
    prefix = f'g_{name}'
    filename = directory / f'g{name}.c'
    source = filename.read_text()
    anchor = f'/**\n * {prefix}_free_full:'
    adapters = f'''static gint
spike_{name}_compare (gconstpointer first, gconstpointer second, gpointer context)
{{
  GCompareFunc *compare = context;
  return (*compare) (first, second);
}}

static void
spike_{name}_destroy (gpointer value, gpointer context)
{{
  GDestroyNotify *destroy = context;
  if (*destroy != NULL)
    (*destroy) (value);
}}

'''
    replacements = {
        anchor: adapters + anchor,
        f'{prefix}_foreach (list, (GFunc) free_func, NULL)':
            f'{prefix}_foreach (list, spike_{name}_destroy, &free_func)',
        f'{prefix}_insert_sorted_real (list, data, (GFunc) func, NULL)':
            f'{prefix}_insert_sorted_real (list, data, (GFunc) spike_{name}_compare, &func)',
        f'{prefix}_sort_real (list, (GFunc) compare_func, NULL)':
            f'{prefix}_sort_real (list, (GFunc) spike_{name}_compare, &compare_func)',
    }
    if f'spike_{name}_compare' in source:
        raise RuntimeError(f'{filename} is already patched')
    for original, replacement in replacements.items():
        if source.count(original) != 1:
            raise RuntimeError(f'Unexpected GLib source: {original}')
        source = source.replace(original, replacement)
    updates[filename] = source
for filename, source in updates.items():
    filename.write_text(source)
