/**
 * Single-process entry for managed Node.js hosting (Hostinger "Entry file": server.js).
 *
 * Starts the compiled Express API (server/dist/server.js, built by `npm run build`) and has it serve
 * the compiled storefront + admin (client/dist) on the same origin, with SPA fallback to index.html.
 * Equivalent to `SERVE_CLIENT=1 npm start`. Configuration comes from the host's environment
 * variables (see .env.example); never upload a .env file.
 */
if (!process.env.SERVE_CLIENT) process.env.SERVE_CLIENT = '1';
require('./server/dist/server.js');
