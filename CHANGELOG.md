# Changelog

Changes to the public interface ([docs/protocol.md](docs/protocol.md)), the
demo and the examples. The interface only ever grows: see the
[compatibility promise](docs/protocol.md#compatibility-promise).

## 1.0.0 (2026-11-27)

- The AngleGenie Bluetooth interface for firmware 0.7.10 and later:
  tracker service (`imu_stream`, `status`, `control`, `events`,
  `attitude`, `serial`), the high-rate stream, Device Information and
  Battery.
- AngleGenie Live, the Web Bluetooth demo: every live reading, button
  clicks, the LED, and recordings to CSV and JSON.
- Python example (bleak): stream and record to CSV.
