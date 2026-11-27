# AngleGenie Bluetooth protocol reference

This is the public Bluetooth Low Energy (BLE) interface of the AngleGenie
motion tracker: everything an app needs to find a unit, connect, read its
identity and battery, stream motion data and drive its light.

It describes **firmware 0.7.10 and later**, which every AngleGenie ships
with. The firmware revision string is in the standard Device Information
Service ([below](#device-information-service-0x180a)).

- [Overview](#overview)
- [Finding a unit](#finding-a-unit)
- [Services at a glance](#services-at-a-glance)
- [Tracker service](#tracker-service)
  - [`imu_stream`](#imu_stream-7f8a0002) · [`status`](#status-7f8a0003) · [`control`](#control-7f8a0004) · [`events`](#events-7f8a0005) · [`attitude`](#attitude-7f8a0006) · [`serial`](#serial-7f8a0007)
- [High-rate stream](#high-rate-stream)
- [Standard services](#device-information-service-0x180a)
- [Units, axes and angles](#units-axes-and-angles)
- [Byte order and parsing rules](#byte-order-and-parsing-rules)
- [What is not part of this interface](#what-is-not-part-of-this-interface)
- [Compatibility promise](#compatibility-promise)

## Overview

AngleGenie is a small tile that rides on the flat of a knife blade. Inside
are a 6-axis inertial sensor (3-axis accelerometer, 3-axis gyroscope), a
Bluetooth radio, one orange LED and one button. It runs from a CR1225 coin
cell.

On the tile itself, the firmware:

- samples the sensor at about 52 Hz,
- fuses accelerometer and gyroscope into a **roll and pitch** (the tile's
  tilt relative to gravity), using a stored, per-unit gyroscope zero,
- sends the raw readings and the fused angles over BLE at about 10 Hz, or
  every sample at about 52 Hz on request.

What you build on top of that (a sharpening angle, a stroke counter, a
game, a data logger) is up to you.

### Session lifecycle

| State | What the unit does | What your app sees |
|---|---|---|
| Asleep | Draws almost nothing. The LED is dark. | Nothing: it does not advertise. |
| Woken | A click of the button wakes it. The LED blinks in pairs (blink-blink … pause). | It advertises as `AngleGenie XXXX`. |
| Connected | The LED goes dark: **your app owns the light** while connected. | Notifications flow once you subscribe. |
| Disconnected | The LED goes back to blinking in pairs and the unit advertises again. | — |
| Idle | After **60 s advertising without a connection** the unit goes back to sleep. | It disappears from scans. |
| Switched off | Holding the button 2 s, or the [power-off command](#control-7f8a0004), fades the LED to dark and puts the unit to sleep. | The link drops. |

**A connected unit stays awake for as long as the link is up.** The idle
timer only runs while nobody is connected. When your app is done with the
unit, send the power-off command (`0x15`) before you disconnect, so the
coin cell is not spent advertising for another minute. This is what the
AngleGenie app does when the user taps *Disconnect*.

Only **one** app can be connected to a unit at a time. If your app cannot
find a unit that is blinking, check that no other phone, tablet or browser
tab is connected to it.

## Finding a unit

**Advertised name**: `AngleGenie XXXX`, where `XXXX` is the unit ID: the
last four characters of its [serial number](#serial-7f8a0007) (for example
`AngleGenie 7081`). Match the name by its `AngleGenie` prefix, never the
whole string.

**Advertised service**: the [tracker service](#tracker-service) UUID
`7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f` is in the scan response. Filtering
on it finds a unit whatever its name.

No pairing or bonding is needed or offered. Connect and go.

The unit requests an ATT MTU of 247 on every connection and a connection
interval of 30 ms. Platforms that let you negotiate the MTU should accept
it; the [high-rate stream](#high-rate-stream) packs more samples into each
notification when it can.

## Services at a glance

| Service | UUID | Use |
|---|---|---|
| Tracker | `7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f` | Motion data, status, control, button events |
| Device Information | `0x180A` | Manufacturer, model, firmware revision |
| Battery | `0x180F` | Battery level, 0-100 % |

On Web Bluetooth, list the tracker service in `filters` or
`optionalServices`, and `device_information` and `battery_service` in
`optionalServices`, or the browser will not let your page reach them.

The unit exposes further services for its own app (firmware updates,
settings, manufacturing). They are not part of this interface; see
[What is not part of this interface](#what-is-not-part-of-this-interface).

## Tracker service

UUID base: `7f8aXXXX-9b3c-4d2e-a1f5-6c8d9e0b1a2f`.

| XXXX | Name | Properties | Payload |
|---|---|---|---|
| `0001` | *(service)* | — | — |
| `0002` | [`imu_stream`](#imu_stream-7f8a0002) | notify | 12 B raw accelerometer + gyroscope, ~10 Hz |
| `0003` | [`status`](#status-7f8a0003) | read, notify | Battery, firmware version, faults, temperature, sample rate, supply voltage |
| `0004` | [`control`](#control-7f8a0004) | write, write without response | 1-byte opcode + arguments |
| `0005` | [`events`](#events-7f8a0005) | notify | 2 B: event code, sequence number |
| `0006` | [`attitude`](#attitude-7f8a0006) | notify | 5 B: roll, pitch, flags, ~10 Hz |
| `0007` | [`serial`](#serial-7f8a0007) | read | 16 ASCII hex characters |

### `imu_stream` (7f8a0002)

Notify. **12 bytes**, six little-endian signed 16-bit integers:

| Offset | Field | Scale |
|---|---|---|
| 0 | `ax` | 0.061 mg per count (±2 g full scale) |
| 2 | `ay` | 0.061 mg per count |
| 4 | `az` | 0.061 mg per count |
| 6 | `gx` | 8.75 mdps per count (±250 °/s full scale) |
| 8 | `gy` | 8.75 mdps per count |
| 10 | `gz` | 8.75 mdps per count |

To convert: `g = count × 0.000061`, `°/s = count × 0.00875`. The same
scale is written in the characteristic's User Description descriptor.

The rate is the sensor rate divided by 5, about **10.4 Hz** (it differs
slightly from unit to unit; read the exact sensor rate from
[`status`](#status-7f8a0003) bytes 8-9 and divide by 5). These are
**raw** readings: the stored gyroscope zero is *not* subtracted from them
(the fused [`attitude`](#attitude-7f8a0006) does subtract it).

Each notification is the latest sample at the time it is sent, not an
average. For every sample, use the [high-rate stream](#high-rate-stream),
which arrives on this same characteristic with a different length.

**Telling the two apart:** a 12-byte notification is a standard sample.
Anything else whose first byte is `0xFA` is a high-rate frame.

### `status` (7f8a0003)

Read, and notify when a value in it changes (the battery level, a fault,
or the temperature by a whole degree). Little-endian. The value has grown
over firmware releases by appending fields; **parse by length** and treat
missing trailing fields as unknown.

| Offset | Size | Field | Meaning |
|---|---|---|---|
| 0 | u8 | `battery_pct` | Battery, 0-100 %. Same value as the Battery Service. `0xFF` = unknown. |
| 1 | u8 | *reserved* | Ignore. |
| 2 | u8 | `fw_major` | Firmware version, major |
| 3 | u8 | `fw_minor` | Firmware version, minor |
| 4 | u8 | `fw_patch` | Firmware version, patch |
| 5 | u8 | `faults` | Latched faults, one bit each: bit *N* set = fault *N*. `0` = healthy. See [Faults](#faults). |
| 6 | i16 | `temp` | The motion sensor's die temperature in 1/256 °C (°C = value / 256). `-32768` (`0x8000`) = no reading. |
| 8 | u16 | `imu_rate` | Sensor sample rate in 0.01 Hz (5206 = 52.06 Hz). Use it, rather than a constant, to turn sample counts into time. |
| 10 | u8 | `imu_part` | Sensor identifier. `0x6C` on production units. Informational. |
| 11 | u16 | `vdd_mv` | Supply voltage now, millivolts. `0` = not measured yet. |
| 13 | … | *reserved* | Diagnostic fields used by the AngleGenie app. Ignore; they may change. |

`vdd_mv` is the coin cell's voltage after the protection diode, measured
about ten times a second. It sags while the radio and LED draw current, so
it is a poor battery gauge on its own: use `battery_pct`, which comes from
a charge-counting fuel gauge.

#### Faults

The LED shows faults as a code (one long blink, then *N* short ones) only
while no app is connected. While connected, your app owns the LED, so if
you show device health, read it here.

| Bit | Fault | What to tell the user |
|---|---|---|
| 1 | Low battery | Replace the CR1225 coin cell. |
| 2 | Motion sensor | Restart the unit (hold the button 2 s, then click). If it persists, contact support. Motion data is not trustworthy while this is set. |
| 3 | Radio | You will not normally see this one, since the radio is how you are reading it. |
| 4 | Storage | Restart the unit. If it persists, contact support. |
| 6 | Button stuck | Check nothing is pressing the button. |

Faults stay latched until the unit restarts. Ignore bits not listed.

### `control` (7f8a0004)

Write (with or without response). The first byte is the opcode; some
opcodes take arguments. An opcode the unit does not accept is answered
with the ATT error *Value Not Allowed* (`0x13`) on a write with response.
Send commands one at a time and wait for each write to complete.

| Opcode | Arguments | Action |
|---|---|---|
| `0x00` | — | Stop the standard `imu_stream` notifications. |
| `0x01` | — | Start them again. On by default. |
| `0x10` | `level` (u8): `0` off, `1` on | Set the LED. |
| `0x13` | `on_ms` (u16 LE), `off_ms` (u16 LE), `count` (u8, 1-20) | Flash the LED `count` times, then return it to the level set with `0x10`. `on_ms` must be at least 1. |
| `0x15` | — | Switch the unit off: the LED fades from full to dark over ~0.7 s, the link drops ~150 ms after the write is acknowledged, and the unit goes to sleep. A button click wakes it. |
| `0x16` | `on` (u8): `0` off, `1` on | Turn the [high-rate stream](#high-rate-stream) on or off. |

Notes:

- **Stream on/off outlives the connection.** `0x00` is not undone by a
  disconnect, so the next app to connect would get no `imu_stream`. Send
  `0x01` after connecting if you want the standard stream, and don't
  leave a unit with it stopped.
- **The LED is yours while connected.** It is dark when you connect and
  stays at whatever you last set; the unit takes it back when the link
  drops. While the user holds the button the unit lights it steadily
  itself (and fades it if they hold for 2 s, which switches the unit off).
  Keep it dark when you are not saying something with it: the LED is the
  largest current draw on the board after the radio.
- **Pulses are timed on the unit**, so a `0x13` train is regular even over
  a busy link. A new `0x13` replaces a train still running.
- **Power off (`0x15`)** is the polite way to end a session. Use a write
  *with response* and close the link only after it is acknowledged, or the
  command can be lost when the link closes (iOS in particular queues
  writes).

All other opcodes are reserved. Do not send them: some run factory
diagnostics or change stored per-unit data the AngleGenie app depends on.

### `events` (7f8a0005)

Notify. **2 bytes**: `[code, seq]`.

| Code | Event |
|---|---|
| `0x01` | **Button click**: a short press and release. |

`seq` counts up by one for every event the unit sends (wrapping at 255),
so a gap means a notification was lost. Ignore codes you do not know: the
unit uses this characteristic to answer the AngleGenie app's own
commands, and may add new events.

A press held for 2 s is not a click: it switches the unit off, and your
app sees the link drop.

### `attitude` (7f8a0006)

Notify. **5 bytes**, about 10.4 Hz:

| Offset | Size | Field | Meaning |
|---|---|---|---|
| 0 | i16 LE | `roll` | Roll in 0.01° (−18000 … 18000) |
| 2 | i16 LE | `pitch` | Pitch in 0.01° (−9000 … 9000) |
| 4 | u8 | `flags` | bit 0: a stored gyroscope zero is in use. bit 1: reserved. Other bits: ignore. |

Roll and pitch come from the unit's own sensor fusion over every 52 Hz
sample: the gyroscope carries the angle through motion, and the
accelerometer, averaged over the last couple of seconds, keeps it from
drifting.
This is the signal the AngleGenie app shows as the sharpening angle. It
is far steadier through a sharpening stroke than an angle computed from
single accelerometer readings, which the stroke's own push and pull
throw off by degrees. See [Units, axes and angles](#units-axes-and-angles).

**Flags bit 0** says whether the unit has a stored gyroscope zero (the
sensor's reading at rest, measured on that unit) and is subtracting it.
When it is clear, fusion runs on the uncorrected gyroscope, and the
angles carry a little more error while the tile is moving. The angles at
rest are unaffected.

### `serial` (7f8a0007)

Read. **16 ASCII characters**, uppercase hexadecimal: the unit's
factory-programmed, read-only 64-bit identifier, for example
`DDFF823B461A7081`. It never changes. The last four characters are the
unit ID in the advertised name.

Use it to tell units apart (your phone cannot see a unit's Bluetooth
address, and on iOS and in browsers the platform's device ID differs per
app). It identifies one physical unit, so treat it as you would any
device identifier under your own privacy policy.

## High-rate stream

Control `0x16 01` switches `imu_stream` from the standard ~10 Hz samples to
**every sensor sample (~52 Hz) with the fused angles made from it**,
batched into frames. It stays on until `0x16 00`, or until the link drops.
While it is on, standard 12-byte notifications stop; `attitude` keeps
arriving at ~10 Hz.

Each notification on `imu_stream` is one frame:

| Offset | Size | Field |
|---|---|---|
| 0 | u8 | `0xFA` (frame marker) |
| 1 | u8 | `count`: samples in this frame |
| 2 | u16 LE | `index` of the first sample |
| 4 | 16 B × `count` | the samples |

Each 16-byte sample:

| Offset | Size | Field |
|---|---|---|
| 0 | 6 × i16 LE | `ax ay az gx gy gz`, raw counts, same scale as [`imu_stream`](#imu_stream-7f8a0002) |
| 12 | i16 LE | `roll`, 0.01° |
| 14 | i16 LE | `pitch`, 0.01° |

The index counts every sample since the stream was switched on, sent or
not, and wraps at 65536. Sample *k* of a frame has index `index + k`. A
jump in the index means a notification was lost: you know exactly which
samples are missing. The time of a sample is `index / imu_rate` seconds
after the stream started, with `imu_rate` from [`status`](#status-7f8a0003)
bytes 8-9: the unit's own clock, steadier than notification arrival times.

How many samples fit in one frame depends on the negotiated ATT MTU: up
to 14 at MTU 247, 4 at MTU 76, 1 at the BLE minimum of 23. At small MTUs
the notification rate climbs to the sample rate; expect lost frames on a
busy or distant link, and use the index to detect them.

The high-rate stream is meant for recording and analysis. For live
display, `attitude` at ~10 Hz is plenty and costs less battery.

## Device Information Service (0x180A)

Read-only UTF-8 strings.

| Characteristic | UUID | Value |
|---|---|---|
| Manufacturer Name | `0x2A29` | `Seattle Ultrasonics` |
| Model Number | `0x2A24` | `AG-01` |
| Firmware Revision | `0x2A26` | The firmware version, e.g. `0.7.10` |

Other Device Information characteristics may be present; don't rely on
them. The firmware version is also in [`status`](#status-7f8a0003) bytes
2-4.
Firmware is updated only through the AngleGenie app.

## Battery Service (0x180F)

| Characteristic | UUID | Properties | Value |
|---|---|---|---|
| Battery Level | `0x2A19` | read, notify | 0-100 % |

Any BLE tool shows this without knowing the rest of this interface. The
level comes from a fuel gauge that counts the charge the unit has used
since its coin cell was fitted, so it moves slowly and steadily rather
than with the load.

## Units, axes and angles

### Sensor axes

The sensor's axes are fixed to the tile. **X runs along the tile's long
axis**, parallel to the chevron printed on its lid (which the user points
toward the tip of the knife, so X runs along the blade). Z is
perpendicular to the lid, and Y completes a right-handed set across the
tile. With the tile lying still, lid up, the accelerometer reads about
1 g in total, almost all of it on Z.

Signs are easiest to learn by watching: open the [demo](../demo/), tilt
the tile, and watch which values move which way.

### Roll and pitch

`roll` and `pitch` describe the direction of gravity in those axes:

```
roll  = atan2(gy, gz)
pitch = atan2(−gx, √(gy² + gz²))
```

where `(gx, gy, gz)` is the unit's estimate of gravity (from fusion, not a
single accelerometer reading).

- **Roll** is rotation about the tile's long axis. On a knife, with the
  chevron toward the tip, this is the angle the blade makes with the stone:
  **the sharpening angle signal**.
- **Pitch** is the tile's long axis tipping up or down: the knife's tip
  being raised or lowered.

Roll is reliable at any pitch except near ±90° (tile standing on its end),
where it is undefined.

### From roll to a sharpening angle

Roll is measured against gravity, not against the stone, and the tile does
not sit exactly parallel to the edge bevel. The AngleGenie app therefore
works **relative to a zero**:

1. Lay the tile (or the knife, flat on its side, with the tile on it) on
   the stone or the surface you will measure against, and record `roll`
   once it holds still. That is the zero.
2. While sharpening, the angle is the difference, wrapped into
   −180°…180°:

```js
const rel = ((roll - zero + 180) % 360 + 360) % 360 - 180;
const angle = Math.abs(rel);   // tilt away from the zero, either way
```

The sign of `rel` tells you which way the tile is tilted from the zero,
which on a knife tells you which side of the blade faces the stone.

A blade is a wedge, so a tile on its flat face reads a few degrees off the
true edge angle on most knives. How much depends on the knife; the
AngleGenie app knows the wedge of many knives and measures others. For
most experiences the relative angle above is what you want.

### Units in one place

| Quantity | Wire unit | Conversion |
|---|---|---|
| Acceleration | count | × 0.000061 → g (× 0.000598 → m/s²) |
| Angular rate | count | × 0.00875 → °/s |
| Roll, pitch | 0.01° | ÷ 100 → degrees |
| Temperature | 1/256 °C | ÷ 256 → °C |
| Sample rate | 0.01 Hz | ÷ 100 → Hz |
| Supply voltage | mV | — |

## Byte order and parsing rules

- All multi-byte numbers are **little-endian**.
- **Parse by length.** Fixed-size payloads (`imu_stream`, `attitude`,
  `events`) can gain fields at the end in a later firmware; read the fields
  you know and ignore anything after them. `status` already has trailing
  fields you should ignore.
- **Ignore unknown values**: event codes, flag bits, fault bits.
- Don't assume a notification rate. Use `imu_rate` from `status`, and
  timestamps or the high-rate index, for anything time-based.

## What is not part of this interface

The unit exposes more than is described here. The rest is for the
AngleGenie app, manufacturing and our own diagnostics, and is deliberately
left out:

- **Firmware updates.** The unit only installs firmware signed by Seattle
  Ultrasonics, and only the AngleGenie app installs updates. Do not try to
  use the update service; your app cannot produce an image the unit will
  accept, and an interrupted attempt only costs the user battery.
- **Settings and calibration storage.** The unit keeps per-unit settings
  and calibration data (sensor fusion tuning, the gyroscope zero, sensor
  calibration) that the AngleGenie app relies on. Changing them can make
  the unit misbehave in every app.
- **Control opcodes not listed above**, other event codes, and the
  reserved bytes of `status`.
- **Other services** the unit exposes, including a text-based service kept
  for compatibility with an older product. Do not build on them.

These may change or disappear in any firmware release without notice.
Using them is at your own risk and outside the [license](../LICENSE)'s
intended use; please don't.

## Compatibility promise

For everything in this document:

- UUIDs, opcodes, field offsets, units and meanings will not change in a
  firmware release.
- New fields are only ever **appended** to a payload, and new opcodes,
  event codes and flag bits only ever **added**.
- A change that cannot follow those rules gets a new service UUID (the
  `XXXX` block is versioned), so an app written against this document
  simply does not find the new service rather than misreading it.

Changes to this document are listed in [CHANGELOG.md](../CHANGELOG.md).
