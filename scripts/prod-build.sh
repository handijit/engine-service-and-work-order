#!/bin/sh
set -e

# A leftover from an earlier build must never reach the tarball.
rm -rf build
rollup -c
# The one stylesheet: its @imports name the dependencies' stylesheets, resolved by the program's
# bundler.
cp lib/styles.css build/styles.css
