// Run: bun backend/check-cheats.ts
import { decode, encode, formatsFor } from '../shared/cheatCodes';
import { parseCheats, toCht, toJson, toText } from '../shared/cheatFiles';
import type { CheatFormat, CheatSystem, Decoded } from '../shared/cheatTypes';

let failed = 0;
function check(ok: boolean, what: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
}
const h = (n: number) => n.toString(16).toUpperCase();
const show = (list: Decoded[]) => list.map((d) => `${h(d.address)}${d.compare === undefined ? '' : `?${h(d.compare)}`}:${h(d.value)}/${d.width}${d.rom ? 'r' : ''}`).join(' ');

/** A published pair. `both` also requires encode() to reproduce the published string. */
function vector(system: CheatSystem, format: CheatFormat, code: string, expected: string, source: string, both = true) {
  try {
    const list = decode(system, format, code);
    check(show(list) === expected, `${system} ${format} ${code} -> ${expected} (${source})${show(list) === expected ? '' : ` got ${show(list)}`}`);
    if (both) check(encode(system, format, list) === code, `${system} ${format} encodes back to ${code}`);
  } catch (e) {
    check(false, `${system} ${format} ${code}: ${(e as Error).message}`);
  }
}

const TUX = 'tuxnes.sourceforge.net/gamegenie.html';
vector('nes', 'gg', 'SXIOPO', '91D9:AD/8r', 'well-known SMB infinite lives, in libretro-database');
vector('nes', 'gg', 'GOSSIP', 'D1DD:14/8r', TUX, false); // sets the unused length bit, so it re-encodes differently
vector('nes', 'gg', 'ZEXPYGLA', '94A7?3:2/8r', TUX);
vector('gb', 'gameshark', '010238CD', 'CD38:2/8', 'Pan Docs Shark_Cheats.md');
// Real Super Mario Land codes (libretro-database). Expected values worked from Pan Docs' field layout.
vector('gb', 'gg', '00A-17B-C49', '4A17?C8:0/8r', 'Pan Docs layout');
vector('gb', 'gg', 'FF8-60A-E6E', '5860?1:FF/8r', 'Pan Docs layout');
// mGBA src/gba/test/cheats.c raw v3 lines, encrypted here by us; only the raw meaning is published.
for (const [raw, width, address, value] of [['00300000 00000078', 8, 0x03000000, 0x78], ['02300002 00005678', 16, 0x03000002, 0x5678], ['04300004 12345678', 32, 0x03000004, 0x12345678]] as const) {
  const sealed = encode('gba', 'par-v3', { address, value, width, rom: false });
  const d = decode('gba', 'par-v3', sealed)[0];
  check(d.address === address && d.value === value && d.width === width, `gba par-v3 round trip of mGBA vector ${raw}`);
}
// Encrypted codes from libretro-database GBA packs.
vector('gba', 'gameshark-v1', 'A9873144 203A53CE', '20048E0:270F/16', 'Mario & Luigi GameShark pack: 9999 coins');
vector('gba', 'gameshark-v1', 'FFFE50E5 A8AD1330', '3003F62:FF/8', 'same pack');
for (const [code, message] of [['502F4DE9 75D4B6CA', 'Hook'], ['A86CDBA5 19BA49B3', 'game ID'], ['D8BAE4D9 4864DCE5', 'hook']] as const) {
  // Master codes: the right seeds yield a recognisable hook / "BPEE 001DC0DE" line.
  const format = code.startsWith('502F') ? 'gameshark-v1' : 'par-v3';
  try { decode('gba', format, code); check(false, `${code} refused`); } catch (e) { check((e as Error).message.includes(message), `${format} master line ${code} decrypts and is refused as ${message}`); }
}
vector('gba', 'codebreaker', '82002DEC 270F', '2002DEC:270F/16', 'mGBA codebreaker.c type 8; Emerald pack "Max Coins"');
vector('gba', 'codebreaker', '32024AB0 00FF', '2024AB0:FF/8', 'mGBA codebreaker.c type 3');
vector('snes', 'par', '7E0DBF63', '7E0DBF:63/8', 'snes9x S9xProActionReplayToRaw layout');

// SNES Game Genie against an independent formulation: bsnes target-bsnes/tools/cheat-editor.cpp decodeSNES.
const BSNES = [13, 12, 11, 10, 5, 4, 3, 2, 23, 22, 21, 20, 1, 0, 15, 14, 19, 18, 17, 16, 9, 8, 7, 6];
let agree = true;
for (const code of ['EDA5-0F6F', 'C2EC-0700', '2D80-0DE1', '89E4-AFD9', 'DDEA-6F07', '336B-D4D0', 'B9E5-A4AD']) {
  const r = parseInt([...code.toLowerCase().replace('-', '')].map((c) => 'df4709156bc8a23e'.indexOf(c).toString(16)).join(''), 16);
  const address = BSNES.reduce((out, from, i) => out | (((r >>> from) & 1) << (23 - i)), 0);
  const d = decode('snes', 'gg', code)[0];
  agree &&= d.address === address && d.value === r >>> 24 && encode('snes', 'gg', d) === code;
}
check(agree, 'snes gg agrees with the bsnes decoder on 7 Super Mario World pack codes');

// Round trips over a spread of addresses.
const spread: [CheatSystem, CheatFormat, Decoded['width'], number[], boolean?][] = [
  ['nes', 'gg', 8, [0x8000, 0xabcd, 0xffff], true], ['nes', 'par', 8, [0, 0x7ff, 0x6000]], ['snes', 'gg', 8, [0x008000, 0x80ffff, 0xc12345], true],
  ['snes', 'par', 8, [0x7e0000, 0x7fffff]], ['gb', 'gg', 8, [0, 0x1234, 0x7fff], true], ['gbc', 'gameshark', 8, [0xc000, 0xdfff, 0xff80]],
  ...(['gameshark-v1', 'par-v3'] as const).flatMap((f) => ([8, 16, 32] as const).map((w): [CheatSystem, CheatFormat, Decoded['width'], number[]] => ['gba', f, w, [0x02000000, 0x0203fffc, 0x03007ffc]])),
  ['gba', 'gameshark-v1', 16, [0x08000000, 0x09fffffe]], ['gba', 'par-v3', 16, [0x08000000, 0x09fffffe]], ['gba', 'raw', 32, [0x02000000]],
];
for (const [system, format, width, addresses, compares] of spread) {
  let ok = true;
  for (const address of addresses) {
    for (const compare of compares && system !== 'snes' ? [undefined, 0, 0x5a, 0xff] : [undefined]) {
      for (const value of [0, 0x5a, 2 ** width - 1]) {
        const d = decode(system, format, encode(system, format, { address, value, width, compare, rom: false }));
        ok &&= d.length === 1 && d[0].address === address && d[0].value === value && d[0].width === width && d[0].compare === compare;
      }
    }
  }
  check(ok, `round trip ${system} ${format} ${width}-bit`);
}

/** Encrypts any raw AR v3 line, including ones encode() would never produce. */
function seal3(a: number, b: number) {
  const s = [0x7aa9648f, 0x7fae6994, 0xc0efaad5, 0x42712c57];
  const mix = (x: number, sum: number, k: number) => ((x << 4) + s[k]) ^ (x + sum) ^ ((x >>> 5) + s[k + 1]);
  for (let i = 0, sum = 0; i < 32; i++) {
    sum = (sum + 0x9e3779b9) >>> 0;
    a = (a + mix(b, sum, 0)) >>> 0;
    b = (b + mix(a, sum, 2)) >>> 0;
  }
  return `${h(a).padStart(8, '0')} ${h(b).padStart(8, '0')}`;
}
const at = (address: number, value = 1, width: Decoded['width'] = 8): Decoded => ({ address, value, width, rom: false });
const refuses = (what: string, why: RegExp, f: () => unknown) => {
  try { f(); check(false, `refuses ${what}`); } catch (e) { check(why.test((e as Error).message), `refuses ${what}: ${(e as Error).message}`); }
};
refuses('NES Game Genie for a RAM address', /only patches ROM/, () => encode('nes', 'gg', at(0x75)));
refuses('GB Game Genie for a RAM address', /only patches ROM/, () => encode('gb', 'gg', at(0xc000)));
refuses('GB GameShark for ROM', /is ROM/, () => encode('gb', 'gameshark', at(0x100)));
refuses('a banked GameShark type', /RAM bank/, () => decode('gbc', 'gameshark', '920200D0'));
refuses('32-bit CodeBreaker', /no 32-bit/, () => encode('gba', 'codebreaker', at(0x02000000, 1, 32)));
refuses('CodeBreaker type 9', /type 9/, () => decode('gba', 'codebreaker', '90000000 0000'));
// Sealed form of raw "00200000 FFFFFF00": an 8-bit fill of 16 million bytes.
refuses('an AR v3 fill of millions', /fills more than/, () => decode('gba', 'par-v3', seal3(0x00200000, 0xffffff00)));
refuses('a format from another console', /not used/, () => decode('nes', 'gameshark', '010238CD'));
refuses('a value wider than the width', /does not fit/, () => encode('nes', 'raw', at(0, 256)));
check(formatsFor('gba').length === 4 && formatsFor('nes').length === 3, 'formatsFor lists the formats');

// Files
check(parseCheats('cheat0_code = "208+60A+E6E+99D+49C+E62"', 'gb')[0].code === '208-60A-E6E+99D-49C-E62', 'cht: GB code is stored as gambatte parses it');
check(parseCheats('cheat0_code = "D8BAE4D94864DCE5+A86CDBA519BA49B3"', 'gba')[0].code === 'D8BAE4D9+4864DCE5+A86CDBA5+19BA49B3', 'cht: GBA halves are separated');
const plainRaw = parseCheats('cheat0_code = "00226510+000000FF"', 'gba')[0];
check(plainRaw.kind === 'code' && plainRaw.format === undefined, 'cht: unencrypted GBA line stays a code of unknown format');
check(parseCheats('cheat0_code = "$0D24206E"', 'gbc').length === 0, 'cht: encrypted Xploder codes are not imported');
const layouts = (text: string, system: CheatSystem) => parseCheats(text, system).map((c) => `${c.label}=${c.code ?? h(c.address)}`).join('|');
check(layouts('Infinite Lives: SXIOPO', 'nes') === 'Infinite Lives=SXIOPO', 'text: "label: code"');
check(layouts('[Heading]\nMax Money\nSXIOPO', 'nes') === 'Max Money=SXIOPO', 'text: heading and bare label line');
check(layouts('010238CD 999 Lives', 'gb') === '999 Lives=CD38', 'text: number in a description, GB');
check(layouts('82002DEC 270F 9999 Coins', 'gba') === '9999 Coins=2002DEC', 'text: number in a description, GBA');
const twoLine = encode('gba', 'par-v3', { address: 0x08000100, value: 0x1234, width: 16, rom: true }).replace('+', '\n');
check(parseCheats(`# Patch\n${twoLine}`, 'gba').length === 1, 'text: two-line AR v3 ROM patch stays one cheat');
const split = /code = "(\w+\+\w+)"/.exec(toCht(parseCheats('raw:A000:1234', 'gb'), 'gb'));
check(split !== null && decode('gb', 'gameshark', split[1]).length === 2, 'cht: wide value outside system RAM splits into bytes');
const pack = `cheats = 4
cheat0_desc = "Lives"
cheat0_code = "SXIOPO"
cheat0_enable = false
cheat1_desc = "Two"
cheat1_code = "AZSLPIAK+AUSUPLAZ"
cheat1_enable = true
cheat2_desc = "RAM"
cheat2_handler = "1"
cheat2_memory_search_size = "3"
cheat2_address = "1882"
cheat2_value = "9"
cheat3_desc = "bad"
cheat3_code = "hello world"
`;
const nes = parseCheats(pack, 'nes');
check(nes.length === 3 && nes[0].kind === 'code' && nes[1].code === 'AZSLPIAK+AUSUPLAZ' && nes[1].enabled, 'cht: codes, joined codes, bad entry dropped');
check(nes[2].kind === 'raw' && nes[2].address === 1882 && nes[2].value === 9, 'cht: memory entry becomes a raw cheat');
const gb = parseCheats('cheat0_code = "208+60A+E6E+99D+49C+E62"', 'gb');
check(gb.length === 1 && gb[0].kind === 'code' && decode('gb', 'gg', gb[0].code!).length === 2, 'cht: Game Boy "+" groups rejoin into two codes');
const gba = parseCheats('cheat0_code = "A9873144+203A53CE"\ncheat1_code = "82002DEC+270F"\ncheat2_code = "D8BAE4D9+4864DCE5+A86CDBA5+19BA49B3"', 'gba');
check(gba.length === 3 && gba[0].format === 'gameshark-v1' && gba[0].kind === 'raw' && gba[1].format === 'codebreaker' && gba[2].kind === 'code', 'cht: GBA versions detected, master kept as code');
const strip = (list: ReturnType<typeof parseCheats>) => JSON.stringify(list.map((c) => [c.kind, c.address, c.value, c.width, c.compare, c.code]));
for (const [system, list] of [['nes', nes], ['gb', gb], ['gba', gba]] as const) {
  check(strip(parseCheats(toJson(list, system), system)) === strip(list), `json round trip ${system}`);
  check(strip(parseCheats(toCht(list, system), system)) === strip(list), `cht round trip ${system}`);
  check(strip(parseCheats(toText(list, system), system)) === strip(list), `text round trip ${system}`);
}
const iwram = parseCheats('raw:03000010:FF', 'gba');
check(strip(parseCheats(toCht(iwram, 'gba'), 'gba')) === strip(iwram), 'cht: RAM outside the offset window exports as a code');
check(parseCheats('7E0DBF63 Infinite coins', 'snes')[0]?.label === 'Infinite coins', 'text: trailing description');
refuses('a once cheat in .cht', /only JSON/, () => toCht([{ ...nes[2], mode: 'once' }], 'nes'));
refuses('an oversized file', /over 1 MB/, () => parseCheats('x'.repeat((1 << 20) + 1), 'nes'));
refuses('broken JSON', /not valid JSON/, () => parseCheats('{nope', 'nes'));
refuses('JSON for another console', /another console/, () => parseCheats(toJson(nes, 'nes'), 'gb'));
const hostile = parseCheats(JSON.stringify([null, 5, { kind: 'raw', width: 8, mode: 'freeze', address: -1, value: 0 }, { kind: 'raw', width: 8, mode: 'freeze', address: 0, value: 999 },
  { kind: 'code', width: 8, mode: 'freeze', address: 0, value: 0, code: 'A'.repeat(5000) }, { kind: 'raw', width: 8, mode: 'freeze', address: 0, value: 0, label: 'a"\nb'.repeat(99), extra: 1 }]), 'nes');
check(hostile.length === 1 && hostile[0].label.length <= 120 && !/["\n]/.test(hostile[0].label) && !('extra' in hostile[0]), 'hostile JSON is filtered and sanitised');
check(parseCheats(`cheat0_code = "${'7E000001+'.repeat(40)}"`, 'snes').length === 0, 'cht: SNES codes over the core buffer are dropped');

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
