#!/usr/bin/env python3
"""/map_2d, zlib-compressed, for the GCS laptop on the Wi-Fi link.

/map_2d is an uncompressed OccupancyGrid (one byte per 5 cm cell). This node runs on the drone and
publishes the same cells on /nidar/gcs/map_2d/compressed as a std_msgs/UInt8MultiArray: `data` is
zlib(int8 cells), layout.dim[0].label is a JSON header (frame, size, resolution, origin, stamp).
Lossless. Latched, sent on change at most once per second and at least every KEEPALIVE_S, so the
bridge can tell "map unchanged" from "node gone" (it then falls back to /map_2d itself).
Off by default (map2d.launch compressed_map).
"""
import json
import zlib

KEEPALIVE_S = 5.0


def pack(cells, width, height, resolution, ox, oy, oyaw, frame, stamp):
    """(header JSON, compressed bytes) of an int8 cell sequence."""
    import numpy as np
    raw = np.asarray(cells, dtype=np.int8).tobytes()
    if len(raw) != width * height:
        raise ValueError('map has %d cells, header says %d x %d' % (len(raw), width, height))
    head = {'v': 1, 'frame': frame, 'width': width, 'height': height,
            'resolution': round(resolution, 4), 'originX': round(ox, 3), 'originY': round(oy, 3),
            'originYaw': round(oyaw, 4), 'stamp': round(stamp, 3), 'raw_bytes': len(raw)}
    return json.dumps(head), zlib.compress(raw, 6)


def main():
    import math
    import rospy
    from nav_msgs.msg import OccupancyGrid
    from std_msgs.msg import MultiArrayDimension, UInt8MultiArray
    rospy.init_node('map_compressor')
    pub = rospy.Publisher('/nidar/gcs/map_2d/compressed', UInt8MultiArray, queue_size=1, latch=True)
    st = {'msg': None, 'sent': None, 't': 0.0}

    def tick(_evt):
        m, now = st['msg'], rospy.get_time()
        if m is None or (m is st['sent'] and now - st['t'] < KEEPALIVE_S):
            return
        q, o = m.info.origin.orientation, m.info.origin.position
        yaw = math.atan2(2.0 * (q.w * q.z + q.x * q.y), 1.0 - 2.0 * (q.y * q.y + q.z * q.z))
        try:
            head, body = pack(m.data, m.info.width, m.info.height, m.info.resolution, o.x, o.y, yaw,
                              m.header.frame_id, m.header.stamp.to_sec())
        except ValueError as e:
            rospy.logwarn_throttle(10.0, '[map_compressor] %s' % e)
            return
        out = UInt8MultiArray(data=body)
        out.layout.dim = [MultiArrayDimension(label=head, size=len(body), stride=1)]
        pub.publish(out)
        st['sent'], st['t'] = m, now
        rospy.loginfo_throttle(60.0, '[map_compressor] %d -> %d bytes' % (len(m.data), len(body)))

    rospy.Subscriber('/map_2d', OccupancyGrid, lambda m: st.__setitem__('msg', m), queue_size=1,
                     buff_size=2 ** 22)
    rospy.Timer(rospy.Duration(1.0), tick)
    rospy.spin()


if __name__ == '__main__':
    main()
