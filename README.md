# AngleGenie SDK

Build your own apps and experiences on the **AngleGenie**, the knife-mounted
motion tracker from Seattle Ultrasonics. AngleGenie is a small Bluetooth Low
Energy tile with a 6-axis motion sensor, on-board sensor fusion, one LED
and one button. This SDK documents its public Bluetooth interface and gives
you working code to start from.

**Try it now:** [AngleGenie Live](https://developer.anglegenie.com/), a page
that connects to your AngleGenie from Chrome or Edge and shows every live
reading, with short recordings you can download as CSV.

## What's here

| | |
|---|---|
| [docs/getting-started.md](docs/getting-started.md) | From a unit in your hand to data in your code; habits that make an app pleasant to use with AngleGenie; troubleshooting |
| [docs/protocol.md](docs/protocol.md) | The Bluetooth reference: services, characteristics, byte layouts, commands, units and axes |
| [docs/recording-format.md](docs/recording-format.md) | The CSV and JSON recordings the demo and examples write |
| [demo/index.html](demo/index.html) | AngleGenie Live: the demo, as one self-contained HTML file using Web Bluetooth |
| [examples/python](examples/python) | Stream and record from Python on Windows, macOS, Linux or a Raspberry Pi |

## What you can do

- **Identify** a unit: its serial number, firmware version and battery level.
- **Stream motion**: roll and pitch fused on the unit (~10 Hz), raw
  accelerometer and gyroscope (~10 Hz), or every sample with its fused
  angles (~52 Hz) for recording.
- **React to the button**: each click arrives as an event.
- **Drive the LED**: on, off, or a pulse train timed on the unit.
- **Switch the unit off** when your app is done with it.

Firmware updates and the unit's stored settings and calibration are not
part of this interface: they belong to the AngleGenie app, and only
firmware signed by Seattle Ultrasonics runs on an AngleGenie. See
[What is not part of this interface](docs/protocol.md#what-is-not-part-of-this-interface).

## Requirements

- An AngleGenie on firmware **0.7.10 or later** (every unit ships with it;
  the AngleGenie app keeps it up to date).
- A Bluetooth Low Energy central: a phone, tablet or computer. For the web
  demo, Chrome or Edge on Windows, macOS, Linux, ChromeOS or Android.

## Quick look

```js
const device = await navigator.bluetooth.requestDevice({
  filters: [{ namePrefix: 'AngleGenie' }],
  optionalServices: ['7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f'],
});
const server = await device.gatt.connect();
const service = await server.getPrimaryService('7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f');
const attitude = await service.getCharacteristic('7f8a0006-9b3c-4d2e-a1f5-6c8d9e0b1a2f');
attitude.addEventListener('characteristicvaluechanged', (e) => {
  console.log('roll', e.target.value.getInt16(0, true) / 100, '°');
});
await attitude.startNotifications();
```

The full recipe is in [Getting started](docs/getting-started.md).

## Developing this repository

```sh
npm install && npx playwright install chromium
npm test                                  # the demo, end to end, against a simulated AngleGenie
python3 -m unittest discover tests        # the Python protocol module
npm run build-site                        # dist/: the hosted demo with its security headers
```

The demo's tests drive it in a real browser against
[`tests/fake-anglegenie.js`](tests/fake-anglegenie.js), a simulated unit
that speaks this interface. Pushing to `main` publishes the demo to
developer.anglegenie.com ([`.github/workflows/deploy-demo.yml`](.github/workflows/deploy-demo.yml)).

## License

The code and documentation in this repository are licensed under the
[MIT License](LICENSE): use them in your own apps, commercial or not.
"AngleGenie" and "Seattle Ultrasonics" are trademarks of Seattle
Ultrasonics, and the license does not cover them; see
[TRADEMARKS.md](TRADEMARKS.md) for how to name an app that works with
AngleGenie. The AngleGenie firmware and hardware are not covered by this
license.

## Contact

Questions and bugs in the SDK: open an issue here. Security issues: see
[SECURITY.md](SECURITY.md). Anything else: hello@seattleultrasonics.com.
