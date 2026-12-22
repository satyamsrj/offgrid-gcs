#!/usr/bin/env python3
"""Jetson health, once a second, on /nidar/onboard/health (JSON String):

    {"temp_c": 61.5, "zone": "cpu-thermal", "cpu_pct": 43.0, "mem_pct": 58.2, "disk_free_gb": 21.4}

A value that cannot be read is null, never a guess. Reads /sys and /proc only (no tegrastats, no
new package). Runs only while /hardware/commander/extra_checks is "warn" or "block"; otherwise it
exits at once, so the drone runs exactly the nodes it ran before.
"""
import glob
import json
import os
import shutil


def read(path):
    try:
        with open(path) as f:
            return f.read()
    except (OSError, UnicodeDecodeError):
        return None


def hottest(root='/sys/class/thermal'):
    """(deg C, zone name) of the hottest thermal zone, or (None, None)."""
    best = (None, None)
    for d in sorted(glob.glob(os.path.join(root, 'thermal_zone*'))):
        try:
            t = int(read(os.path.join(d, 'temp'))) / 1000.0
        except (TypeError, ValueError):
            continue                    # a powered-down zone cannot be read
        if -40.0 < t < 150.0 and (best[0] is None or t > best[0]):
            best = (round(t, 1), (read(os.path.join(d, 'type')) or '').strip())
    return best


def mem_pct(text):
    """Memory in use, percent, from /proc/meminfo (MemAvailable, so caches do not count)."""
    kv = {}
    for line in (text or '').splitlines():
        parts = line.replace(':', ' ').split()
        if len(parts) >= 2 and parts[1].isdigit():
            kv[parts[0]] = int(parts[1])
    total, avail = kv.get('MemTotal'), kv.get('MemAvailable')
    return round(100.0 * (total - avail) / total, 1) if total and avail is not None else None


def cpu_times(text):
    """(busy, total) jiffies of all cores from /proc/stat, or None."""
    for line in (text or '').splitlines():
        if line.startswith('cpu '):
            v = [int(x) for x in line.split()[1:9]]
            return sum(v) - v[3] - v[4], sum(v)     # idle, iowait
    return None


def cpu_pct(before, after):
    if before is None or after is None or after[1] <= before[1]:
        return None
    return round(100.0 * (after[0] - before[0]) / (after[1] - before[1]), 1)


def disk_free_gb(path='/'):
    try:
        return round(shutil.disk_usage(path).free / 1e9, 1)
    except OSError:
        return None


def main():
    import rospy
    from std_msgs.msg import String
    rospy.init_node('jetson_health')
    if str(rospy.get_param('/hardware/commander/extra_checks', 'off')).lower() not in ('warn', 'block'):
        rospy.loginfo('[jetson_health] commander.extra_checks is off: not needed, exiting')
        return
    pub = rospy.Publisher('/nidar/onboard/health', String, queue_size=1)
    rate, last = rospy.Rate(1.0), None
    while not rospy.is_shutdown():
        now = cpu_times(read('/proc/stat'))
        t, zone = hottest()
        pub.publish(String(data=json.dumps({
            'temp_c': t, 'zone': zone, 'cpu_pct': cpu_pct(last, now),
            'mem_pct': mem_pct(read('/proc/meminfo')), 'disk_free_gb': disk_free_gb()})))
        last = now
        try:
            rate.sleep()
        except rospy.ROSInterruptException:
            break


if __name__ == '__main__':
    main()
