/**
 * Paths that only vulnerability scanners and bots request: secret files, version-control folders,
 * WordPress/PHP admin pages, server scripts and backups. The storefront is a single-page app that
 * answers every unknown path with its page; for these it returns a plain 404 instead, so scanners
 * see "nothing here" rather than a 200 on /.env (ULTIMATE_ANTI_ABUSE_AUDIT.md AB-08). Shared by
 * the API (when it serves the built storefront) and `vite preview` (client/vite.config.ts).
 */
export const PROBE_PATH =
  /^\/(?:\.(?:env|git|svn|hg|ht\w*|aws|ssh|docker\w*|npmrc|DS_Store|vscode|idea)(?:[/.].*)?|wp-\w+(?:\/.*)?|wordpress(?:\/.*)?|xmlrpc\.php|phpmyadmin(?:\/.*)?|pma(?:\/.*)?|cgi-bin(?:\/.*)?|vendor\/.*|server-status|actuator(?:\/.*)?)$|\.(?:php\d?|phtml|asp|aspx|jsp|cgi|pl|sh|ini|sql|bak|old|orig|swp|log|env|ya?ml|config|conf|dump|tar|gz|zip|7z|rar)$/i;

export const isProbePath = (pathname: string) => PROBE_PATH.test(pathname);
