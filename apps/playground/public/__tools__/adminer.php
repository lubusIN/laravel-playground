<?php
// Adminer wrapper for Laravel Playground (SQLite).
// The SQLite DB file is: /workspace/database/database.sqlite
header('Content-Type: text/html; charset=utf-8');

$dbPath = '/workspace/database/database.sqlite';
@mkdir(dirname($dbPath), 0777, true);
if (!file_exists($dbPath)) { @touch($dbPath); }

// Keep Adminer UI clean in a WASM sandbox; warnings are usually not actionable for users.
error_reporting(E_ALL & ~E_WARNING & ~E_NOTICE & ~E_DEPRECATED);
@ini_set('display_errors', '0');
@ini_set('html_errors', '0');
@set_error_handler(function ($errno) {
  // Swallow common non-fatal noise that otherwise clutters the UI in sandboxed environments.
  return in_array($errno, [E_WARNING, E_NOTICE, E_DEPRECATED, E_USER_DEPRECATED, E_USER_NOTICE, E_STRICT], true);
});

// Force SQLite driver + DB path via query param so Adminer doesn't default to MySQL.
//
// Some sandboxed SAPIs may not populate $_GET; fall back to parsing QUERY_STRING/REQUEST_URI.
if (!isset($_GET['sqlite'])) {
  $qs = $_SERVER['QUERY_STRING'] ?? '';
  if (!is_string($qs) || $qs === '') {
    $ru = $_SERVER['REQUEST_URI'] ?? '';
    if (is_string($ru)) {
      $pos = strpos($ru, '?');
      if ($pos !== false) $qs = substr($ru, $pos + 1);
    }
  }
  if (is_string($qs) && $qs !== '') {
    $tmp = [];
    @parse_str($qs, $tmp);
    if (isset($tmp['sqlite']) && is_string($tmp['sqlite']) && $tmp['sqlite'] !== '') {
      $_GET['sqlite'] = $tmp['sqlite'];
    }
  }
}
if (!isset($_GET['sqlite']) || !is_string($_GET['sqlite']) || $_GET['sqlite'] === '') {
  $_GET['sqlite'] = $dbPath;
}

// Ensure the Adminer session works (Adminer uses PHP sessions for auth + messages).
$sessionDir = '/workspace/storage/framework/sessions/adminer';
@mkdir($sessionDir, 0777, true);
@ini_set('session.save_path', $sessionDir);
@ini_set('session.use_strict_mode', '0');
@ini_set('session.use_only_cookies', '0');
if (function_exists('session_status') && session_status() !== PHP_SESSION_ACTIVE) {
  @session_start();
}

// Make Adminer behave like an SQLite inspector by default:
// - no username/password prompt
// - always clear any stored password (SQLite in Adminer does not use a password)
// - auto-auth into the sandboxed SQLite file
if (!array_key_exists('username', $_GET)) $_GET['username'] = '';
// Adminer uses the db query param to select a database. For SQLite, that value is the file path.
if (!array_key_exists('db', $_GET) || !is_string($_GET['db']) || $_GET['db'] === '') $_GET['db'] = (string) ($_GET['sqlite'] ?? $dbPath);
if (isset($_SESSION) && is_array($_SESSION)) {
  $driver = 'sqlite';
  $server = (string) ($_GET['sqlite'] ?? $dbPath);
  $user = (string) ($_GET['username'] ?? '');
  if (!isset($_SESSION['pwds'])) $_SESSION['pwds'] = [];
  if (!isset($_SESSION['db'])) $_SESSION['db'] = [];

  // Force empty password to avoid Adminer's "without a password" guard.
  $_SESSION['pwds'][$driver][$server][$user] = '';
  $_SESSION['db'][$driver][$server][$user][''] = true;

  // Clear permanent-login cookie if present (can reintroduce stored passwords).
  if (isset($_COOKIE['adminer_permanent'])) {
    @setcookie('adminer_permanent', '', time() - 3600, '/');
    $_COOKIE['adminer_permanent'] = '';
  }
}

// Adminer customization hook: always force SQLite credentials (password must be empty for SQLite).
function adminer_object() {
  return new class extends Adminer {
    function login($_e, $F) {
      // Allow empty passwords for SQLite (it doesn't support passwords).
      return true;
    }

    function credentials() {
      $dbPath = '/workspace/database/database.sqlite';
      $server = $_GET['sqlite'] ?? $dbPath;
      if (!is_string($server) || $server === '') $server = $dbPath;
      return array($server, '', '');
    }

    function database() {
      return '';
    }

    function loginFormField($name, $heading, $field) {
      if ($name === 'server' || $name === 'username' || $name === 'password' || $name === 'db') return '';
      return $heading . $field;
    }
  };
}

$core = __DIR__ . '/adminer-core.php';
if (!file_exists($core)) {
  http_response_code(503);
  echo '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="font-family: ui-sans-serif, system-ui; padding: 24px;">';
  echo '<h1 style="margin:0 0 8px 0;">Adminer is not installed</h1>';
  echo '<p style="margin:0 0 12px 0;">Rebuild <code>rootfs.zip</code> (it downloads Adminer during <code>pnpm base-image</code>).</p>';
  echo '<p style="margin:0 0 12px 0;">SQLite file: <code>/workspace/database/database.sqlite</code></p>';
  echo '</body></html>';
  exit;
}

require $core;
