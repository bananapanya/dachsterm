#!/bin/sh
set -eu
umask 077
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -addext basicConstraints=critical,CA:FALSE -days 1 \
  -keyout /dev/shm/http.key -out /dev/shm/http.pem 2>/dev/null
umask 022
dd if=/dev/zero of=/tmp/bulk bs=1M count=4 2>/dev/null
exec nginx -g 'daemon off;'
