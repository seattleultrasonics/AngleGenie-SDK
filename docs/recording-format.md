# Recording format

The demo ([AngleGenie Live](https://developer.anglegenie.com/)) and the
[Python example](../examples/python) write recordings as CSV, and the demo
can also write the same recording as JSON with details of the unit and the
button clicks.

## CSV

One header row, then one row per motion sample.

| Column | Unit | Meaning |
|---|---|---|
| `t_s` | s | Time since the recording started. High-rate: from the unit's own clock (`index / imu_rate`). Standard: when the sample arrived. |
| `index` | — | High-rate only: the sample's number since the recording started. Gaps are samples lost on the link. Empty for the standard stream. |
| `ax_g`, `ay_g`, `az_g` | g | Accelerometer |
| `gx_dps`, `gy_dps`, `gz_dps` | °/s | Gyroscope, raw (the stored gyro zero is not subtracted) |
| `roll_deg`, `pitch_deg` | ° | Fused attitude. High-rate: made from this very sample. Standard: the latest attitude notification when the sample arrived. |
| `host_ms` | ms | Demo only: when the notification arrived, from the start of the recording. |

```csv
t_s,index,ax_g,ay_g,az_g,gx_dps,gy_dps,gz_dps,roll_deg,pitch_deg,host_ms
0.0000,0,-0.00494,0.25327,0.96398,7.849,1.199,0.297,14.71,0.28,12
0.0197,1,-0.00415,0.25516,0.96587,7.822,1.199,0.297,14.76,0.29,12
```

## JSON (demo)

```json
{
 "format": "anglegenie-recording/1",
 "started": "2026-11-27T20:16:48.120Z",
 "duration_s": 10.004,
 "mode": "high-rate",
 "stopped": "finished",
 "device": {
  "name": "AngleGenie 7081",
  "serial": "DDFF823B461A7081",
  "firmware": "0.7.10",
  "imu_rate_hz": 50.66,
  "gyro_zero_stored": true
 },
 "zero_roll_deg": 2.31,
 "samples": 506,
 "lost_samples": 0,
 "notes": "…",
 "columns": ["t_s", "index", "ax_g", "…", "host_ms"],
 "events": [{ "t_s": 3.214, "event": "button_click" }],
 "rows": [[0, 0, -0.00494, 0.25327, 0.96398, 7.849, 1.199, 0.297, 14.71, 0.28, 12]]
}
```

`rows` holds the same values as the CSV, in `columns` order, with `null`
for an empty cell. `mode` is `standard` or `high-rate`; `stopped` is
`finished`, `stopped` (by the user) or `link dropped`; `zero_roll_deg` is
the zero set in the demo, or `null`.

New fields may be added to the JSON; the `format` changes only if an
existing field changes meaning.
