"""Stream and record an AngleGenie from Python.

    pip install bleak
    python anglegenie_stream.py                       # live roll, pitch and button clicks
    python anglegenie_stream.py --record out.csv --seconds 10
    python anglegenie_stream.py --record out.csv --seconds 10 --high-rate
    python anglegenie_stream.py --power-off           # switch the unit off when done

Click the AngleGenie's button first: it advertises for a minute.
Works on Windows, macOS and Linux (including a Raspberry Pi) through bleak.

Copyright (c) 2026 Seattle Ultrasonics. MIT License, see LICENSE.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import sys
import time

from bleak import BleakClient, BleakScanner

import anglegenie_protocol as ag

CSV_HEADER = ["t_s", "index", "ax_g", "ay_g", "az_g", "gx_dps", "gy_dps", "gz_dps", "roll_deg", "pitch_deg"]


async def find_unit(timeout: float):
    print("Looking for an AngleGenie (click its button)…")
    device = await BleakScanner.find_device_by_filter(
        lambda d, adv: (d.name or adv.local_name or "").startswith(ag.NAME_PREFIX)
        or ag.SERVICE in [u.lower() for u in adv.service_uuids],
        timeout=timeout,
    )
    if device is None:
        sys.exit("No AngleGenie found. Click its button and try again (and close the AngleGenie app).")
    return device


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--record", metavar="CSV", help="write samples to this CSV file")
    parser.add_argument("--seconds", type=float, default=10, help="how long to stream (default 10)")
    parser.add_argument("--high-rate", action="store_true", help="every sample (~52 Hz) instead of ~10 Hz")
    parser.add_argument("--power-off", action="store_true", help="switch the unit off at the end")
    parser.add_argument("--scan-timeout", type=float, default=15)
    args = parser.parse_args()

    device = await find_unit(args.scan_timeout)
    async with BleakClient(device) as client:
        serial = (await client.read_gatt_char(ag.SERIAL)).decode().strip()
        status = ag.parse_status(await client.read_gatt_char(ag.STATUS))
        rate = status.imu_rate_hz or 52.06
        print(f"Connected: {device.name}, serial {serial}, firmware {status.firmware}, "
              f"battery {status.battery_pct} %, sensor {rate:.2f} Hz")
        if status.faults:
            print(f"The unit reports a fault: {', '.join(status.faults)}")

        rows: list[list] = []
        latest_attitude: ag.Attitude | None = None
        tracker = ag.IndexTracker()
        first_abs: int | None = None
        t0 = time.monotonic()

        def on_attitude(_, data: bytearray) -> None:
            nonlocal latest_attitude
            latest_attitude = ag.parse_attitude(bytes(data))
            if not args.record:
                a = latest_attitude
                print(f"\rroll {a.roll:+7.2f}°  pitch {a.pitch:+7.2f}°", end="", flush=True)

        def on_imu(_, data: bytearray) -> None:
            nonlocal first_abs
            data = bytes(data)
            if ag.is_frame(data):
                first, samples = ag.parse_frame(data)
                start = tracker.absolute(first, len(samples))
                if first_abs is None:
                    first_abs = start
                for k, s in enumerate(samples):
                    i = start + k - first_abs
                    rows.append([i / rate, i, s.ax, s.ay, s.az, s.gx, s.gy, s.gz, s.roll, s.pitch])
            elif len(data) >= 12:
                s = ag.parse_imu(data)
                a = latest_attitude
                rows.append([time.monotonic() - t0, None, s.ax, s.ay, s.az, s.gx, s.gy, s.gz,
                             a.roll if a else None, a.pitch if a else None])

        def on_event(_, data: bytearray) -> None:
            code, seq = ag.parse_event(bytes(data))
            if code == ag.EVENT_BUTTON_CLICK:
                print(f"\nButton click (event #{seq})")

        await client.start_notify(ag.ATTITUDE, on_attitude)
        await client.start_notify(ag.IMU_STREAM, on_imu)
        await client.start_notify(ag.EVENTS, on_event)
        # The standard stream stays off across connections if an app stopped it.
        await client.write_gatt_char(ag.CONTROL, bytes([ag.OP_STREAM_START]), response=True)
        if args.high_rate:
            await client.write_gatt_char(ag.CONTROL, ag.high_rate(True), response=True)
        await client.write_gatt_char(ag.CONTROL, ag.led_pulse(120, 180, 2), response=True)

        # Start the clock (and the high-rate index) from here.
        rows.clear()
        first_abs = None
        t0 = time.monotonic()
        await asyncio.sleep(args.seconds)

        if args.high_rate:
            await client.write_gatt_char(ag.CONTROL, ag.high_rate(False), response=True)
        print(f"\n{len(rows)} samples in {args.seconds:g} s"
              + (f", {tracker.lost} lost on the way" if tracker.lost else ""))

        if args.record:
            with open(args.record, "w", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(CSV_HEADER)
                for row in rows:
                    writer.writerow(["" if v is None else (f"{v:.5f}" if isinstance(v, float) else v) for v in row])
            print(f"Wrote {args.record}")

        if args.power_off:
            # Acknowledged before the link closes, or it can be lost with the link.
            await client.write_gatt_char(ag.CONTROL, ag.power_off(), response=True)
            print("Switched off. Click its button to wake it.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
