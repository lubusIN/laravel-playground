export function artisanWrapperPhp(argsJsonPath: string): string {
  return `<?php
$json = @file_get_contents(${JSON.stringify(argsJsonPath)});
$args = $json ? json_decode($json, true) : [];
if (!is_array($args)) { $args = []; }
array_unshift($args, 'artisan');
$GLOBALS['argv'] = $args;
$GLOBALS['argc'] = count($args);
$_SERVER['argv'] = $args;
$_SERVER['argc'] = count($args);
require __DIR__ . '/artisan';
`;
}

