#!/usr/bin/env bash
# End-to-end check of the Let's Encrypt mode against Pebble, Let's Encrypt's own
# test certificate authority, running on this machine. Nothing leaves it.
#
# Needs: a built server (npm run build), and `pebble` and `pebble-challtestsrv` on PATH:
#   go install github.com/letsencrypt/pebble/v2/cmd/pebble@latest
#   go install github.com/letsencrypt/pebble/v2/cmd/pebble-challtestsrv@latest
set -euo pipefail

DOMAIN=cellar.pourfolio.test
WORK=$(mktemp -d)
PIDS=()
cleanup() { kill "${PIDS[@]}" 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT

# Pebble needs an HTTPS certificate of its own; make a throwaway authority for it.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj "/CN=test authority" \
  -keyout "$WORK/ca.key" -out "$WORK/ca.pem" 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=localhost" \
  -keyout "$WORK/pebble.key" -out "$WORK/pebble.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1' > "$WORK/ext"
openssl x509 -req -in "$WORK/pebble.csr" -CA "$WORK/ca.pem" -CAkey "$WORK/ca.key" -CAcreateserial -days 1 \
  -extfile "$WORK/ext" -out "$WORK/pebble.pem" 2>/dev/null
cat > "$WORK/pebble.json" <<JSON
{ "pebble": { "listenAddress": "127.0.0.1:14000", "managementListenAddress": "127.0.0.1:15000",
  "certificate": "$WORK/pebble.pem", "privateKey": "$WORK/pebble.key",
  "httpPort": 5002, "tlsPort": 5001, "ocspResponderURL": "", "externalAccountBindingRequired": false } }
JSON

# A test DNS server that answers every name with this machine, so the authority's
# check of $DOMAIN comes back to the Pourfolio server started below.
pebble-challtestsrv -defaultIPv4 127.0.0.1 -defaultIPv6 "" -dnsserver 127.0.0.1:8053 -http01 "" -https01 "" -tlsalpn01 "" -doh "" > "$WORK/dns.log" 2>&1 &
PIDS+=($!)
PEBBLE_VA_NOSLEEP=1 PEBBLE_WFE_NONCEREJECT=0 pebble -config "$WORK/pebble.json" -dnsserver 127.0.0.1:8053 > "$WORK/pebble.log" 2>&1 &
PIDS+=($!)
for i in $(seq 1 30); do curl -fsS --cacert "$WORK/ca.pem" https://localhost:14000/dir >/dev/null 2>&1 && break || sleep 0.5; done

start() {
  NODE_EXTRA_CA_CERTS="$WORK/ca.pem" POURFOLIO_ACME_DIRECTORY=https://localhost:14000/dir POURFOLIO_TLS_DOMAIN=$DOMAIN \
    POURFOLIO_DATA="$WORK/data" PORT=8444 POURFOLIO_HTTP_PORT=5002 node dist/server/index.js >> "$WORK/server.log" 2>&1 &
  SERVER=$!
  PIDS+=($SERVER)
}
fail() {
  echo "FAILED: $1"
  echo "--- server"; cat "$WORK/server.log" || true
  echo "--- test dns"; tail -20 "$WORK/dns.log" || true
  echo "--- authority"; tail -15 "$WORK/pebble.log" || true
  exit 1
}
served_cert() { echo | openssl s_client -connect localhost:8444 -servername $DOMAIN 2>/dev/null | openssl x509 -noout "$@"; }

start
for i in $(seq 1 60); do curl -fsS http://localhost:5002/healthz >/dev/null 2>&1 && break || sleep 1; done
curl -fsS http://localhost:5002/healthz | grep -q '"mode":"letsencrypt"' || fail "no certificate was issued"
served_cert -ext subjectAltName | grep -q "DNS:$DOMAIN" || fail "the served certificate is not for $DOMAIN"
served_cert -issuer | grep -qi pebble || fail "the served certificate is not from the test authority"
curl -fsSk https://localhost:8444/api/state | grep -q "\"name\":\"$DOMAIN\"" || fail "the app is not answering over HTTPS"
test "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' http://localhost:5002/anything)" = "308 https://$DOMAIN/anything" || fail "plain HTTP does not redirect to HTTPS"
test "$(stat -c %a "$WORK/data/tls/$DOMAIN.key")" = "600" || fail "the private key is readable by others"

# A restart reuses the stored certificate instead of asking for another.
SERIAL=$(served_cert -serial)
kill $SERVER; wait $SERVER 2>/dev/null || true
start
for i in $(seq 1 30); do curl -fsS http://localhost:5002/healthz >/dev/null 2>&1 && break || sleep 1; done
test "$(served_cert -serial)" = "$SERIAL" || fail "a restart did not reuse the stored certificate"
test "$(grep -c 'Asking Let' "$WORK/server.log")" = "1" || fail "a restart asked for a new certificate"
echo "let's encrypt mode: ok"
