// Self-check: runtime\bun\bun.exe frontend\src\components\cheats\values.check.ts
import { parseValue, swapBytes, unsigned, validCheats } from './values';

const eq = (got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
eq(parseValue('255', 8, false, false), 255);
eq(parseValue('256', 8, false, false), null);
eq(parseValue('-1', 8, false, false), null);
eq(parseValue('-128', 8, true, false), -128);
eq(parseValue('128', 8, true, false), null);
eq(parseValue('$FF', 8, true, true), -1);
eq(parseValue('0xFFFFFFFF', 32, false, true), 0xffffffff);
eq(parseValue('1.5', 16, false, false), null);
eq(unsigned(-1, 16), 0xffff);
eq(swapBytes(0x11223344, 32), 0x44332211);
const good = { id: 'a', label: '', enabled: true, kind: 'raw', address: 1, width: 8, value: 9, mode: 'freeze' };
eq(validCheats([good]), [good]);
eq(validCheats([good, { ...good, value: 256 }]), null);
eq(validCheats([{ ...good, kind: 'code' }]), null);
eq(validCheats({}), null);
console.log('PASS  cheat values');
