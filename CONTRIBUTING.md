# Contributing

Issues and pull requests are welcome: corrections to the docs, fixes to
the demo and examples, and examples for other platforms.

- Keep the demo one self-contained file with no libraries and nothing
  loaded from elsewhere (its hosting allows nothing else).
- Use only the interface in [docs/protocol.md](docs/protocol.md). Pull
  requests that use the parts of the device it lists as out of scope
  (firmware updates, settings, calibration storage) can't be accepted.
- Run `npm test` and `python3 -m unittest discover tests` before you push.

By contributing you agree that your contribution is licensed under the
[MIT License](LICENSE).
