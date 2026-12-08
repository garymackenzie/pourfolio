#!/usr/bin/env bash
# End-to-end check of HTTPS with a supplied certificate.
# Usage: scripts/tls-smoke.sh <https port> <http port> <ca certificate>
# The server must be running with POURFOLIO_TLS_CERT/KEY for the name cellar.test and POURFOLIO_PASSWORD=ci-only-password.
set -euo pipefail
HTTPS=$1; HTTP=$2; CA=$3
call() { curl -sS --noproxy cellar.test --cacert "$CA" --resolve "cellar.test:$HTTPS:127.0.0.1" "$@"; }

for i in $(seq 1 30); do curl -fsS "http://localhost:$HTTP/healthz" >/dev/null 2>&1 && break || sleep 1; done
curl -fsS "http://localhost:$HTTP/healthz" | grep -q '"mode":"files"'
# The app answers over HTTPS with the supplied certificate, verified against its authority.
call -f "https://cellar.test:$HTTPS/" | grep -q '<title>Pourfolio</title>'
# Signing in over HTTPS gives a Secure cookie, and HSTS is on.
HEADERS=$(call -D - -o /dev/null -X POST -H 'Content-Type: application/json' -d '{"password":"ci-only-password"}' "https://cellar.test:$HTTPS/api/login")
echo "$HEADERS" | grep -qi '^set-cookie: pourfolio_session=.*Secure'
echo "$HEADERS" | grep -qi '^strict-transport-security:'
# Plain HTTP only redirects.
test "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H 'Host: cellar.test' "http://localhost:$HTTP/some/page")" = "308 https://cellar.test/some/page"
echo "https with a supplied certificate: ok"
