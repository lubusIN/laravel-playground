import sys
from pathlib import Path

filename = Path(sys.argv[1]) / 'target/arm/helper.c'
source = filename.read_text()
original = 'keys = g_list_sort(keys, (GCompareFunc)cpreg_key_compare);'
replacement = 'keys = g_list_sort_with_data(keys, cpreg_key_compare, NULL);'
if source.count(original) != 1:
    raise RuntimeError('Unexpected pinned ARM comparator call site')
filename.write_text(source.replace(original, replacement))
