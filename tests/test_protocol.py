"""Tests for examples/python/anglegenie_protocol.py. Run: python -m unittest discover tests"""

import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "examples" / "python"))

import anglegenie_protocol as ag  # noqa: E402


class Parsers(unittest.TestCase):
    def test_imu(self):
        s = ag.parse_imu(struct.pack("<6h", 0, 0, 16393, 1143, -1143, 0))
        self.assertAlmostEqual(s.az, 1.0, places=3)
        self.assertAlmostEqual(s.gx, 10.0, places=2)
        self.assertAlmostEqual(s.gy, -10.0, places=2)
        self.assertFalse(ag.is_frame(struct.pack("<6h", 0xFA, 0, 0, 0, 0, 0)))

    def test_frame(self):
        data = bytes([0xFA, 2]) + struct.pack("<H", 65535)
        data += struct.pack("<8h", 0, 0, 16393, 0, 0, 0, 1500, -250)
        data += struct.pack("<8h", 0, 0, 16393, 0, 0, 0, 1510, -240)
        self.assertTrue(ag.is_frame(data))
        first, samples = ag.parse_frame(data)
        self.assertEqual(first, 65535)
        self.assertEqual([s.index for s in samples], [65535, 0])
        self.assertEqual(samples[0].roll, 15.0)
        self.assertEqual(samples[1].pitch, -2.4)

    def test_attitude(self):
        a = ag.parse_attitude(struct.pack("<hhB", -1234, 567, 0x03))
        self.assertEqual((a.roll, a.pitch, a.gyro_zero_stored), (-12.34, 5.67, True))
        self.assertFalse(ag.parse_attitude(struct.pack("<hhB", 0, 0, 0x02)).gyro_zero_stored)

    def test_status_by_length(self):
        full = bytes([87, 0, 0, 7, 10, 0x44]) + struct.pack("<hHBH", 6272, 5066, 0x6C, 2950) + bytes(6)
        s = ag.parse_status(full)
        self.assertEqual(s.battery_pct, 87)
        self.assertEqual(s.firmware, "0.7.10")
        self.assertEqual(s.faults, ["motion sensor", "button stuck"])
        self.assertEqual(s.temp_c, 24.5)
        self.assertEqual(s.imu_rate_hz, 50.66)
        self.assertEqual(s.vdd_mv, 2950)
        short = ag.parse_status(bytes([0xFF, 0, 0, 7, 10]))
        self.assertIsNone(short.battery_pct)
        self.assertIsNone(short.fault_mask)
        self.assertIsNone(short.imu_rate_hz)
        self.assertIsNone(ag.parse_status(full[:6] + struct.pack("<h", -32768)).temp_c)

    def test_control_packets(self):
        self.assertEqual(ag.led(True), b"\x10\x01")
        self.assertEqual(ag.led_pulse(120, 180, 3), bytes([0x13, 120, 0, 180, 0, 3]))
        self.assertEqual(ag.high_rate(False), b"\x16\x00")
        self.assertEqual(ag.power_off(), b"\x15")
        with self.assertRaises(ValueError):
            ag.led_pulse(100, 100, 21)

    def test_from_zero(self):
        self.assertAlmostEqual(ag.from_zero(175, -170), -15)
        self.assertAlmostEqual(ag.from_zero(-170, 175), 15)
        self.assertAlmostEqual(ag.from_zero(20, 5), 15)

    def test_index_tracker(self):
        t = ag.IndexTracker()
        self.assertEqual(t.absolute(65528, 4), 65528)
        self.assertEqual(t.absolute(65532, 4), 65532)
        self.assertEqual(t.absolute(4, 4), 65540)  # wrapped, and the frame at 0 was lost
        self.assertEqual(t.lost, 4)


if __name__ == "__main__":
    unittest.main()
