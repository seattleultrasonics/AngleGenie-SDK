/*
 * A simulated AngleGenie behind a fake navigator.bluetooth, for testing the
 * demo in a browser with no radio. It speaks the public interface in
 * docs/protocol.md: the tracker service, Device Information and Battery.
 *
 * Loaded before the page (Playwright addInitScript). Test hooks on window:
 *   __ag.writes          every control packet written, as arrays of bytes
 *   __ag.requests        the options passed to requestDevice
 *   __ag.click()         a button click (events 0x01)
 *   __ag.dropFrames      high-rate frame numbers to drop (to test loss counting)
 *   __ag.mtu             ATT MTU the "link" negotiated (samples per frame)
 */
(() => {
  const SVC = '7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f';
  const U = (n) => `7f8a000${n}-9b3c-4d2e-a1f5-6c8d9e0b1a2f`;
  const SERIAL = 'DDFF823B461A7081';
  const RATE = 50.66; // a real unit's trimmed rate
  const ATT_ERR_VALUE_NOT_ALLOWED = 'NotSupportedError';

  const hooks = { writes: [], requests: [], dropFrames: new Set(), mtu: 76, click: null };
  window.__ag = hooks;

  const le16 = (v) => [v & 0xff, (v >> 8) & 0xff];
  const dv = (bytes) => new DataView(new Uint8Array(bytes).buffer);

  class Char extends EventTarget {
    constructor(uuid, { read, write } = {}) {
      super();
      this.uuid = uuid;
      this.value = null;
      this.notifying = false;
      this._read = read;
      this._write = write;
    }
    async readValue() {
      if (!this._read) throw new DOMException('read not permitted', 'NotSupportedError');
      this.value = this._read();
      return this.value;
    }
    async startNotifications() { this.notifying = true; return this; }
    async stopNotifications() { this.notifying = false; return this; }
    async writeValueWithResponse(data) { return this._write(new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data)); }
    async writeValueWithoutResponse(data) { return this.writeValueWithResponse(data); }
    async writeValue(data) { return this.writeValueWithResponse(data); }
    notify(bytes) {
      if (!this.notifying) return;
      this.value = dv(bytes);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }

  class Service {
    constructor(uuid, chars) { this.uuid = uuid; this.chars = new Map(chars.map((c) => [c.uuid, c])); }
    async getCharacteristic(uuid) {
      const c = this.chars.get(String(uuid).toLowerCase());
      if (!c) throw new DOMException(`No characteristic ${uuid}`, 'NotFoundError');
      return c;
    }
  }

  // ---- the unit's state ----------------------------------------------------
  const unit = {
    streamOn: true,
    highRate: false,
    frIndex: 0,
    frameNo: 0,
    led: 0,
    t: 0,
    evSeq: 0,
    battery: 87,
  };

  const text = (s) => () => dv([...new TextEncoder().encode(s)]);
  const statusBytes = () => [
    unit.battery, 0, 0, 7, 10, 0,
    ...le16(Math.round(24.5 * 256)),
    ...le16(Math.round(RATE * 100)),
    0x6c,
    ...le16(2950),
    ...le16(2900), ...le16(1234), 0x01, 0x80, // reserved tail
  ];

  const imu = new Char(U(2));
  const status = new Char(U(3), { read: () => dv(statusBytes()) });
  const events = new Char(U(5));
  const attitude = new Char(U(6));
  const serial = new Char(U(7), { read: text(SERIAL) });
  const control = new Char(U(4), {
    write: async (p) => {
      hooks.writes.push(Array.from(p));
      switch (p[0]) {
        case 0x00: unit.streamOn = false; break;
        case 0x01: unit.streamOn = true; break;
        case 0x10: unit.led = p[1] ? 1 : 0; break;
        case 0x13: if (p.length < 6 || p[5] < 1 || p[5] > 20) throw new DOMException('bad pulse', ATT_ERR_VALUE_NOT_ALLOWED); break;
        case 0x15: setTimeout(() => device._drop(), 150); break;
        case 0x16: unit.highRate = p[1] !== 0; unit.frIndex = 0; unit.frameNo = 0; break;
        default: throw new DOMException('Value not allowed', ATT_ERR_VALUE_NOT_ALLOWED);
      }
    },
  });
  const battLevel = new Char('00002a19-0000-1000-8000-00805f9b34fb', { read: () => dv([unit.battery]) });
  const dis = new Service('0000180a-0000-1000-8000-00805f9b34fb', [
    new Char('00002a29-0000-1000-8000-00805f9b34fb', { read: text('Seattle Ultrasonics') }),
    new Char('00002a24-0000-1000-8000-00805f9b34fb', { read: text('AG-01') }),
    new Char('00002a26-0000-1000-8000-00805f9b34fb', { read: text('0.7.10') }),
  ]);
  const services = {
    [SVC]: new Service(SVC, [imu, status, control, events, attitude, serial]),
    '0000180a-0000-1000-8000-00805f9b34fb': dis,
    '0000180f-0000-1000-8000-00805f9b34fb': new Service('0000180f-0000-1000-8000-00805f9b34fb', [battLevel]),
  };
  const ALIASES = { device_information: '0000180a-0000-1000-8000-00805f9b34fb', battery_service: '0000180f-0000-1000-8000-00805f9b34fb' };
  const CHAR_ALIASES = {
    manufacturer_name_string: '00002a29-0000-1000-8000-00805f9b34fb',
    model_number_string: '00002a24-0000-1000-8000-00805f9b34fb',
    firmware_revision_string: '00002a26-0000-1000-8000-00805f9b34fb',
    battery_level: '00002a19-0000-1000-8000-00805f9b34fb',
  };
  for (const s of Object.values(services)) {
    const get = s.getCharacteristic.bind(s);
    s.getCharacteristic = (uuid) => get(CHAR_ALIASES[uuid] || uuid);
  }

  // ---- motion: a slow rock about the long axis, a little noise -----------
  const sample = (t) => {
    const roll = 15 * Math.sin(t * 0.8);
    const pitch = 4 * Math.sin(t * 0.3);
    const r = (roll * Math.PI) / 180, p = (pitch * Math.PI) / 180;
    const g = [-Math.sin(p), Math.cos(p) * Math.sin(r), Math.cos(p) * Math.cos(r)];
    const acc = g.map((v) => Math.round((v + (Math.random() - 0.5) * 0.004) / 0.000061));
    const gyro = [12 * 0.8 * Math.cos(t * 0.8), 1.2 * Math.cos(t * 0.3), 0.3].map((v) => Math.round(v / 0.00875));
    return { acc, gyro, roll: Math.round(roll * 100), pitch: Math.round(pitch * 100) };
  };

  let timers = [];
  const startTimers = () => {
    let k = 0;
    // The sensor: every sample feeds the high-rate frames; every 5th is the standard stream.
    timers.push(setInterval(() => {
      unit.t += 1 / RATE;
      const s = sample(unit.t);
      if (unit.highRate) {
        unit.pending = unit.pending || [];
        unit.pending.push(s);
        const cap = Math.max(1, Math.min(14, Math.floor((hooks.mtu - 3 - 4) / 16)));
        if (unit.pending.length >= cap) {
          const first = unit.frIndex;
          const bytes = [0xfa, unit.pending.length, ...le16(first & 0xffff)];
          for (const q of unit.pending) bytes.push(...q.acc.flatMap(le16), ...q.gyro.flatMap(le16), ...le16(q.roll), ...le16(q.pitch));
          if (!hooks.dropFrames.has(unit.frameNo)) imu.notify(bytes);
          unit.frIndex += unit.pending.length;
          unit.frameNo += 1;
          unit.pending = [];
        }
      }
      k += 1;
      if (k % 5 === 0) {
        if (unit.streamOn && !unit.highRate) imu.notify([...s.acc.flatMap(le16), ...s.gyro.flatMap(le16)]);
        attitude.notify([...le16(s.roll), ...le16(s.pitch), 0x01]);
      }
    }, 1000 / RATE));
  };
  const stopTimers = () => { timers.forEach(clearInterval); timers = []; };

  hooks.click = () => events.notify([0x01, unit.evSeq++ & 0xff]);

  // ---- device and GATT server --------------------------------------------
  const device = new (class extends EventTarget {})();
  device.name = 'AngleGenie 7081';
  device.id = 'fake-anglegenie';
  device.gatt = {
    connected: false,
    device,
    async connect() {
      this.connected = true;
      startTimers();
      return this;
    },
    disconnect() { device._drop(); },
    async getPrimaryService(uuid) {
      const s = services[ALIASES[uuid] || String(uuid).toLowerCase()];
      const allowed = hooks.requests.at(-1);
      const asked = [...(allowed.optionalServices || []), ...allowed.filters.flatMap((f) => f.services || [])]
        .map((u) => ALIASES[u] || u);
      if (!s || !asked.includes(s.uuid)) throw new DOMException(`No service ${uuid}`, 'NotFoundError');
      return s;
    },
  };
  device._drop = () => {
    if (!device.gatt.connected) return;
    device.gatt.connected = false;
    unit.highRate = false;
    stopTimers();
    for (const c of [imu, status, events, attitude, battLevel]) c.notifying = false;
    device.dispatchEvent(new Event('gattserverdisconnected'));
  };

  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: {
      async getAvailability() { return true; },
      async requestDevice(options) {
        hooks.requests.push(JSON.parse(JSON.stringify(options)));
        return device;
      },
    },
  });
})();
