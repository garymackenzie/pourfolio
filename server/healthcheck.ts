// Used by the container's health check: exits 0 when Pourfolio is serving.
const tls = process.env.POURFOLIO_TLS_DOMAIN || process.env.POURFOLIO_TLS_CERT || process.env.POURFOLIO_TLS_KEY;
const port = tls ? (process.env.POURFOLIO_HTTP_PORT ?? 8000) : (process.env.PORT ?? 8080);
fetch(`http://localhost:${port}/healthz`).then(
  (r) => process.exit(r.ok ? 0 : 1),
  () => process.exit(1),
);
