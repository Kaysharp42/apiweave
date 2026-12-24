#!/usr/bin/env bash
# Package this checkout's development app, in its own profile.
exec "$(dirname "$0")/desktop.sh" build
