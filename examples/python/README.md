# Python example

Stream an AngleGenie and record it to CSV, from Windows, macOS, Linux or a
Raspberry Pi, using [bleak](https://github.com/hbldh/bleak).

```sh
pip install -r requirements.txt
python anglegenie_stream.py                                  # live roll and pitch, button clicks
python anglegenie_stream.py --record run.csv --seconds 10    # ~10 Hz to CSV
python anglegenie_stream.py --record run.csv --high-rate     # every sample, ~52 Hz
python anglegenie_stream.py --power-off                      # switch the unit off at the end
```

Click the AngleGenie's button first (its light blinks in pairs), and close
the AngleGenie app: a unit talks to one app at a time.

| File | |
|---|---|
| `anglegenie_protocol.py` | UUIDs, scales, parsers and command packets. No dependencies: use it with any BLE library. |
| `anglegenie_stream.py` | The command-line example built on it. |

The CSV columns are in [docs/recording-format.md](../../docs/recording-format.md).
On Linux, bleak needs BlueZ 5.55 or later; on macOS, allow your terminal to
use Bluetooth when asked.
