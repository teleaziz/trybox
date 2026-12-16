#!/bin/sh
set -eu
umask 077
test -n "${TRYBOX_USERNAME:-}"
test -n "${TRYBOX_PASSWORD:-}"
test -s pb_hooks/guard.pb.js
test -s pb_migrations/1797200000_trial.js
test -w pb_data

# Seed before binding the port. Never pass credentials on the command line.
./pocketbase migrate up --automigrate=false
unset TRYBOX_USERNAME TRYBOX_PASSWORD
exec ./pocketbase serve --http=0.0.0.0:8090 --automigrate=false
