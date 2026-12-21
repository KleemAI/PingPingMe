#!/bin/sh
# Run from LiveKit's service as ExecStartPre (network) and ExecStartPost (media).
set -eu
phase=${1:?network or media}
address=${2:?server IPv4 address}
port=${3:?UDP mux port}
case "$phase" in
  network) tries=40 ;;
  media) tries=20 ;;
  *) exit 2 ;;
esac
while [ "$tries" -gt 0 ]; do
  if [ "$phase" = network ]; then
    # network-online.target can complete before the public interface gains carrier.
    iface=$(ip -4 -o addr show up scope global | awk -v addr="$address" '
      {split($4, parts, "/"); if (parts[1] == addr) {print $2;exit}}')
    if [ -n "$iface" ] && ip -o link show dev "$iface" | grep -q LOWER_UP &&
       ip -4 route show default | grep -Ev 'linkdown|dead' | grep -q '^default '; then
      exit 0
    fi
  elif ss -H -4 -lun "sport = :$port" | awk -v endpoint="$address:$port" -v any="0.0.0.0:$port" '
      $4 == endpoint || $4 == any {found=1} END {exit !found}'; then
    exit 0
  fi
  tries=$((tries - 1))
  sleep 1
done
echo "LiveKit readiness check failed ($phase)" >&2
exit 1
