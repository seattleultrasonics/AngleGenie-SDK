"""AngleGenie Bluetooth protocol: UUIDs, scales and parsers.

Pure Python with no dependencies, so it works with any BLE library. The
protocol is documented in docs/protocol.md of the AngleGenie SDK.

Copyright (c) 2026 Seattle Ultrasonics. MIT License, see LICENSE.
"""

from __future__ import annotations

import struct
from dataclasses import dataclass, field

NAME_PREFIX = "AngleGenie"

SERVICE = "7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f"
IMU_STREAM = "7f8a0002-9b3c-4d2e-a1f5-6c8d9e0b1a2f"
STATUS = "7f8a0003-9b3c-4d2e-a1f5-6c8d9e0b1a2f"
CONTROL = "7f8a0004-9b3c-4d2e-a1f5-6c8d9e0b1a2f"
EVENTS = "7f8a0005-9b3c-4d2e-a1f5-6c8d9e0b1a2f"
ATTITUDE = "7f8a0006-9b3c-4d2e-a1f5-6c8d9e0b1a2f"
SERIAL = "7f8a0007-9b3c-4d2e-a1f5-6c8d9e0b1a2f"

FIRMWARE_REVISION = "00002a26-0000-1000-8000-00805f9b34fb"
BATTERY_LEVEL = "00002a19-0000-1000-8000-00805f9b34fb"

G_PER_COUNT = 0.000061  # accelerometer, ±2 g
DPS_PER_COUNT = 0.00875  # gyroscope, ±250 °/s
FRAME_MARKER = 0xFA  # high-rate frame on imu_stream

OP_STREAM_STOP = 0x00
OP_STREAM_START = 0x01
OP_LED = 0x10
OP_LED_PULSE = 0x13
OP_POWER_OFF = 0x15
OP_HIGH_RATE = 0x16

EVENT_BUTTON_CLICK = 0x01

FAULTS = {1: "low battery", 2: "motion sensor", 3: "radio", 4: "storage", 6: "button stuck"}


@dataclass
class ImuSample:
    """Accelerometer in g, gyroscope in °/s. High-rate samples add index, roll and pitch."""

    ax: float
    ay: float
    az: float
    gx: float
    gy: float
    gz: float
    index: int | None = None
    roll: float | None = None
    pitch: float | None = None


@dataclass
class Attitude:
    roll: float  # degrees
    pitch: float  # degrees
    gyro_zero_stored: bool


@dataclass
class Status:
    battery_pct: int | None
    firmware: str | None
    fault_mask: int | None
    faults: list[str] = field(default_factory=list)
    temp_c: float | None = None
    imu_rate_hz: float | None = None
    imu_part: int | None = None
    vdd_mv: int | None = None


def parse_imu(data: bytes) -> ImuSample:
    """imu_stream, 12 bytes."""
    ax, ay, az, gx, gy, gz = struct.unpack_from("<6h", data)
    return ImuSample(
        ax * G_PER_COUNT, ay * G_PER_COUNT, az * G_PER_COUNT,
        gx * DPS_PER_COUNT, gy * DPS_PER_COUNT, gz * DPS_PER_COUNT,
    )


def is_frame(data: bytes) -> bool:
    """A high-rate frame rather than a 12-byte standard sample."""
    return len(data) != 12 and len(data) >= 4 and data[0] == FRAME_MARKER


def parse_frame(data: bytes) -> tuple[int, list[ImuSample]]:
    """imu_stream while the high-rate stream is on: (first index, samples)."""
    count = data[1]
    (first,) = struct.unpack_from("<H", data, 2)
    samples = []
    for k in range(count):
        offset = 4 + 16 * k
        if offset + 16 > len(data):
            break
        ax, ay, az, gx, gy, gz, roll, pitch = struct.unpack_from("<8h", data, offset)
        samples.append(ImuSample(
            ax * G_PER_COUNT, ay * G_PER_COUNT, az * G_PER_COUNT,
            gx * DPS_PER_COUNT, gy * DPS_PER_COUNT, gz * DPS_PER_COUNT,
            index=(first + k) & 0xFFFF, roll=roll / 100, pitch=pitch / 100,
        ))
    return first, samples


def parse_attitude(data: bytes) -> Attitude:
    """attitude, 5 bytes."""
    roll, pitch = struct.unpack_from("<hh", data)
    flags = data[4] if len(data) >= 5 else 0
    return Attitude(roll / 100, pitch / 100, bool(flags & 0x01))


def parse_event(data: bytes) -> tuple[int, int | None]:
    """events, 2 bytes: (code, sequence number)."""
    return data[0], (data[1] if len(data) >= 2 else None)


def parse_status(data: bytes) -> Status:
    """status: parsed by length; None = not reported. Bytes 1 and 13+ are reserved."""
    n = len(data)
    battery = data[0] if n >= 1 else None
    mask = data[5] if n >= 6 else None
    temp = struct.unpack_from("<h", data, 6)[0] if n >= 8 else None
    rate = struct.unpack_from("<H", data, 8)[0] if n >= 10 else None
    vdd = struct.unpack_from("<H", data, 11)[0] if n >= 13 else None
    return Status(
        battery_pct=None if battery is None or battery > 100 else battery,
        firmware=f"{data[2]}.{data[3]}.{data[4]}" if n >= 5 else None,
        fault_mask=mask,
        faults=[name for bit, name in FAULTS.items() if mask and mask & (1 << bit)],
        temp_c=None if temp is None or temp == -32768 else temp / 256,
        imu_rate_hz=rate / 100 if rate else None,
        imu_part=data[10] if n >= 11 else None,
        vdd_mv=vdd or None,
    )


def led(on: bool) -> bytes:
    return bytes([OP_LED, 1 if on else 0])


def led_pulse(on_ms: int, off_ms: int, count: int) -> bytes:
    if not 1 <= count <= 20 or on_ms < 1:
        raise ValueError("count is 1-20 and on_ms at least 1")
    return struct.pack("<BHHB", OP_LED_PULSE, on_ms, off_ms, count)


def high_rate(on: bool) -> bytes:
    return bytes([OP_HIGH_RATE, 1 if on else 0])


def power_off() -> bytes:
    return bytes([OP_POWER_OFF])


def from_zero(roll: float, zero: float) -> float:
    """Tilt from a zero roll, wrapped into -180…180 degrees."""
    return ((roll - zero + 180) % 360 + 360) % 360 - 180


class IndexTracker:
    """Unwraps the high-rate stream's 16-bit index and counts lost samples."""

    def __init__(self) -> None:
        self.expected: int | None = None
        self.base = 0
        self.last: int | None = None
        self.lost = 0

    def absolute(self, first: int, count: int) -> int:
        """Absolute index of a frame's first sample; updates the loss count."""
        if self.last is not None:
            gap = (first - self.expected) & 0xFFFF
            if 0 < gap < 0x8000:
                self.lost += gap
            if first < self.last:
                self.base += 0x10000
        self.last = first
        self.expected = (first + count) & 0xFFFF
        return self.base + first
