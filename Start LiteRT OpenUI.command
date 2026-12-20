#!/bin/bash

cd "$(dirname "$0")" || exit 1
python3 scripts/start_local.py
status=$?
printf "\nLiteRT OpenUI berhenti (status %s).\nTekan Enter untuk menutup jendela ini." "$status"
read -r
exit "$status"
