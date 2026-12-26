#!/bin/sh

trap 'exit 0' INT TERM
while :; do
  php worker.php
  sleep 1
done
