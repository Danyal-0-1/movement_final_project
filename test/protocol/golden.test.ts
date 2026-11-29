import { describe, expect, it } from 'vitest';
import { CMD_PING, CMD_REBOOT_ALL } from '../../src/protocol/constants.js';
import {
  bytesToHex,
  encodeCommand,
  encodeComponent,
  encodePod,
  encodeStatus,
} from '../../src/protocol/encode.js';
import { golden } from '../helpers.js';

describe('golden vectors: the encoder (brief §2.2)', () => {
  const g = golden();

  it('encodes the LeftHand pose', () => {
    const bytes = encodePod({ id: 5, battPercent: 87, q: { x: 0, y: 0, z: 0, w: 1 }, count: 258, ms: 4660 });
    expect(bytesToHex(bytes)).toBe(bytesToHex(g.pod_lefthand));
  });

  it('encodes (−0.5, 0.5, −0.5, 0.5) for LeftLeg, truncating toward zero', () => {
    const bytes = encodePod({
      id: 10,
      battPercent: 100,
      q: { x: -0.5, y: 0.5, z: -0.5, w: 0.5 },
      count: 65535,
      ms: 0,
    });
    expect(bytesToHex(bytes)).toBe(bytesToHex(g.pod_leftleg));
  });

  it('truncates toward zero: −0.5 → −16383, not −16384', () => {
    expect(encodeComponent(-0.5)).toBe(-16383);
    expect(encodeComponent(0.5)).toBe(16383);
    expect(encodeComponent(1)).toBe(32767);
    expect(encodeComponent(-1)).toBe(-32767);
    expect(encodeComponent(0.99999)).toBe(32766);
    expect(encodeComponent(2)).toBe(32767);
  });

  it('encodes the status record "hello"', () => {
    expect(bytesToHex(encodeStatus('hello'))).toBe(bytesToHex(g.status_hello));
  });

  it('encodes the reboot-all command frame, with its checksum', () => {
    expect(bytesToHex(encodeCommand(CMD_REBOOT_ALL))).toBe(bytesToHex(g.cmd_reboot_all));
  });

  it('encodes ping as AA 55 FC 02 00 02', () => {
    expect(bytesToHex(encodeCommand(CMD_PING))).toBe('AA 55 FC 02 00 02');
  });

  it('refuses any command other than ping and reboot (rule 0.3)', () => {
    for (let cmd = 0; cmd < 256; cmd++) {
      if (cmd === CMD_PING || cmd === CMD_REBOOT_ALL) continue;
      expect(() => encodeCommand(cmd)).toThrow();
    }
  });

  it('refuses pod ids above 16', () => {
    expect(() => encodePod({ id: 17, battPercent: 0, q: { x: 0, y: 0, z: 0, w: 1 }, count: 0, ms: 0 })).toThrow();
  });
});
