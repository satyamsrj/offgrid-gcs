#!/bin/bash
# Run once on Linux after bringing this folder over from Windows, before building or simulating:
#
#   bash scripts/linux_prepare.sh          # fix
#   bash scripts/linux_prepare.sh --check  # only report, exit 1 when something needs fixing
#
# Windows leaves two things behind that stop ROS and bash here: CRLF line endings ("python3\r: No
# such file") and missing execute bits (rosrun / roslaunch: "couldn't find executable"). Only this
# project's own scripts and launch/config text are touched, never PX4 or the third_party sources.
set -u
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR" || exit 1
CHECK=0; [ "${1:-}" = "--check" ] && CHECK=1
DIRS=(); for d in catkin_ws/src/nidar catkin_ws/src/sim scripts gcs/scripts gcs/bridge tools docker simulation/px4_1162_overlay; do
    [ -d "$d" ] && DIRS+=("$d")
done
crlf=0; exe=0
while IFS= read -r -d '' f; do
    if grep -qU $'\r$' "$f"; then
        crlf=$((crlf + 1)); [ $CHECK = 1 ] || sed -b -i 's/\r$//' "$f"
    fi
    if [ ! -x "$f" ] && head -c 2 "$f" | grep -q '^#!'; then
        exe=$((exe + 1)); [ $CHECK = 1 ] || chmod +x "$f"
    fi
done < <(find "${DIRS[@]}" run.sh -type f \
    \( -name '*.sh' -o -name '*.py' -o -name '*.launch' -o -name '*.yaml' -o -name '*.xml' -o -name '*.cfg' \
       -o -name '*.world' -o -name '*.sdf' -o -name '*.urdf' -o -name '*.xacro' -o -path '*/airframes/*' \) \
    -not -path '*/node_modules/*' -not -path '*/__pycache__/*' -print0)
echo "line endings: $crlf file(s), execute bits: $exe file(s) $([ $CHECK = 1 ] && echo 'need fixing' || echo 'fixed')"
if [ $CHECK = 1 ] && [ $((crlf + exe)) -gt 0 ]; then exit 1; fi
exit 0
