# Getting started

This guide takes you from a unit in your hand to live data in your own
code, and covers what to get right so your app is pleasant to use with
an AngleGenie. The byte-level details are in the
[protocol reference](protocol.md).

1. [Try the demo](#1-try-the-demo)
2. [Pick your platform](#2-pick-your-platform)
3. [Connect and stream](#3-connect-and-stream)
4. [Be a good citizen](#4-be-a-good-citizen)
5. [Turn roll into an angle](#5-turn-roll-into-an-angle)
6. [Record data](#6-record-data)
7. [Troubleshooting](#7-troubleshooting)

## 1. Try the demo

Open **[AngleGenie Live](https://developer.anglegenie.com/)** in Chrome or
Edge on a computer or an Android phone, click the button on your
AngleGenie once (its light blinks in pairs), and press **Connect**. You
will see everything the unit reports, live.

The demo is one HTML file, [`demo/index.html`](../demo/index.html), with no
libraries. To run your own copy, serve it from `localhost` (Web Bluetooth
only works on secure pages, and `localhost` counts):

```sh
cd demo
python3 -m http.server 8000     # then open http://localhost:8000
```

## 2. Pick your platform

AngleGenie is a standard Bluetooth Low Energy peripheral with no pairing,
so any BLE stack can talk to it.

| Platform | Use | Notes |
|---|---|---|
| Web (Chrome, Edge; desktop and Android) | [Web Bluetooth](https://developer.mozilla.org/docs/Web/API/Web_Bluetooth_API) | The demo is a complete example. Safari and Firefox have no Web Bluetooth; on iPhone and iPad, browsers such as Bluefy do. |
| iOS, iPadOS, macOS | Core Bluetooth | Add `NSBluetoothAlwaysUsageDescription` to your Info.plist. |
| Android | `android.bluetooth.le`, or a library such as Nordic's Android BLE Library | Android 12+: request `BLUETOOTH_SCAN` and `BLUETOOTH_CONNECT`. |
| Flutter, React Native | e.g. `flutter_blue_plus`, `react-native-ble-plx` | Same recipe as below. |
| Python (Windows, macOS, Linux, Raspberry Pi) | [bleak](https://github.com/hbldh/bleak) | See [`examples/python`](../examples/python). |

## 3. Connect and stream

The recipe is the same on every platform:

1. **Scan** for a name starting with `AngleGenie`, or for the tracker
   service UUID `7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f`.
2. **Connect.** Give the unit a moment (a few hundred milliseconds) before
   discovering services; asking the instant the link comes up can fail.
3. **Read** `serial` and `status` once: who it is, its firmware and battery.
4. **Subscribe** to `attitude` (roll and pitch), `imu_stream` (raw
   motion), `events` (button clicks) and `status` (changes).
5. **Write `0x01` to `control`**, so the standard motion stream is on even
   if a previous app turned it off.

In a web page:

```js
const SERVICE = '7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f';
const ATTITUDE = '7f8a0006-9b3c-4d2e-a1f5-6c8d9e0b1a2f';
const EVENTS = '7f8a0005-9b3c-4d2e-a1f5-6c8d9e0b1a2f';

// Must run from a user gesture, e.g. a button's click handler.
const device = await navigator.bluetooth.requestDevice({
  filters: [{ namePrefix: 'AngleGenie' }],
  optionalServices: [SERVICE, 'battery_service'],
});
const server = await device.gatt.connect();
await new Promise((r) => setTimeout(r, 400));
const service = await server.getPrimaryService(SERVICE);

const attitude = await service.getCharacteristic(ATTITUDE);
attitude.addEventListener('characteristicvaluechanged', (e) => {
  const v = e.target.value;
  const roll = v.getInt16(0, true) / 100;    // degrees
  const pitch = v.getInt16(2, true) / 100;   // degrees
  console.log(`roll ${roll.toFixed(2)}°  pitch ${pitch.toFixed(2)}°`);
});
await attitude.startNotifications();

const events = await service.getCharacteristic(EVENTS);
events.addEventListener('characteristicvaluechanged', (e) => {
  if (e.target.value.getUint8(0) === 0x01) console.log('button click');
});
await events.startNotifications();
```

In Python, [`examples/python/anglegenie_stream.py`](../examples/python/anglegenie_stream.py)
does the whole recipe and records to CSV.

Web Bluetooth runs one GATT operation at a time per device: wait for each
read, write and `startNotifications` before starting the next (the demo
queues them).

## 4. Be a good citizen

The unit runs on a small coin cell and has one light and one button that
the user already knows the meaning of. A few habits keep your app from
surprising them:

- **Switch it off when you're done.** A connected unit stays awake. When
  your app finishes, write `0x15` to `control` (with response), then
  disconnect. Disconnecting without it leaves the unit advertising for a
  minute before it sleeps.
- **Keep the light meaningful.** While you are connected the light is
  yours and starts dark. Use it to say something (on target, a step
  done), not as decoration, and don't leave it on: it is the biggest power
  draw after the radio. Pulses (`0x13`) are timed on the unit, so they stay
  crisp even when the link is busy.
- **Leave the button's long press alone.** Holding the button 2 s always
  switches the unit off, whatever your app is doing. A click arrives as an
  event: use it freely (next step, start, zero).
- **Expect the link to drop.** The user may switch the unit off, walk out
  of range, or the battery may run out. Handle the disconnect, keep what
  you recorded, and offer to reconnect (the user clicks the button to wake
  the unit).
- **One app at a time.** If the AngleGenie app (or another tab) is
  connected, your app will not see the unit. Say so when a scan finds
  nothing.
- **Show faults.** While you are connected the unit cannot blink its fault
  codes. If `status` byte 5 is non-zero, tell the user (see
  [Faults](protocol.md#faults)).
- **Leave the restricted parts alone.** Firmware updates, settings and
  calibration storage are the AngleGenie app's. Writing to them can make a
  unit misbehave everywhere. They are not part of the
  [interface](protocol.md#what-is-not-part-of-this-interface).

## 5. Turn roll into an angle

`attitude.roll` is the tile's tilt about its long axis relative to gravity.
To measure an angle against a surface (a sharpening stone, a jig, a
table), take a **zero** on that surface and subtract it:

```js
// 1. The tile (or the knife with the tile on it) lying flat on the reference, still:
const zero = roll;

// 2. Later:
const rel = ((roll - zero + 180) % 360 + 360) % 360 - 180;  // −180…180
const angle = Math.abs(rel);
const side = Math.sign(rel);   // which way it tilts: on a knife, which face is down
```

Wait for the reading to settle before taking the zero: watch that roll
stays within a fraction of a degree for a second or two. The demo's
**Set zero** button does this subtraction.

Use `attitude` for angles rather than computing them from the raw
accelerometer: a sharpening stroke pushes and pulls the tile, which
throws a raw accelerometer angle off by degrees, while the unit's fused
roll rides through it. `pitch` is handy to detect a tip raised too high,
or a unit standing on end (where roll is undefined).

## 6. Record data

The demo records up to a minute (or until you stop) and downloads it.
The Python example records too. The formats are described in
[recording-format.md](recording-format.md).

For analysis, record the **high-rate stream** (`control 0x16 01`): every
52 Hz sample with the fused angles made from it, an index that reveals any
lost samples, and timing from the unit's own clock. The standard ~10 Hz
stream is lighter on the battery and the link and is enough for a live
display.

## 7. Troubleshooting

| Symptom | Likely cause |
|---|---|
| The unit doesn't appear in a scan | It is asleep (click its button; the light blinks in pairs), or another app is connected to it, or it advertised for a minute and went back to sleep. |
| Connect works, then service discovery fails | Asked too soon after the link came up: wait ~400 ms. Or, in a browser, the service is missing from `optionalServices`. |
| No `imu_stream` notifications | A previous app wrote `0x00`. Write `0x01` after connecting. With the high-rate stream on, standard samples stop and frames arrive instead. |
| The light doesn't come on | It is dark until your app writes `0x10 01`. While the user holds the button the unit drives it itself. |
| The link drops after a 2 s button hold | That is the off gesture. The unit is asleep: click to wake it. |
| High-rate frames go missing | Small ATT MTU or a busy, distant link. The index tells you exactly what was lost; move closer, and let the MTU exchange happen (the unit asks for 247). |
| Angles read a few degrees off a known surface | The tile measures its own lid, not the surface: take a zero on the reference. On a knife, the blade's wedge shape adds a fixed offset. |
| `status` byte 5 is non-zero | A latched fault: see [Faults](protocol.md#faults). |

Still stuck? Open an issue on this repository with your platform, the
firmware version from the demo, and what you tried.
