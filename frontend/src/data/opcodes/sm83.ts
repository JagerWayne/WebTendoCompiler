// Game Boy / Game Boy Color CPU. The opcode matrix is regular, so it is generated from its bit fields.
import { flagString, hex2, rows, type CpuSet, type Form, type Op } from './types';

const FLAGS = ['Z', 'N', 'H', 'C'];
const R = ['b', 'c', 'd', 'e', 'h', 'l', '[hl]', 'a'];
const RP = ['bc', 'de', 'hl', 'sp'];
const RP2 = ['bc', 'de', 'hl', 'af'];
const CC = ['nz', 'z', 'nc', 'c'];
const ALU = ['add', 'adc', 'sub', 'sbc', 'and', 'xor', 'or', 'cp'];
const ROT = ['rlc', 'rrc', 'rl', 'rr', 'sla', 'sra', 'swap', 'srl'];
const ALU_FLAGS = ['Z N0 H C', 'Z N0 H C', 'Z N1 H C', 'Z N1 H C', 'Z N0 H1 C0', 'Z N0 H0 C0', 'Z N0 H0 C0', 'Z N1 H C'];
export const UNDEFINED = [0xd3, 0xdb, 0xdd, 0xe3, 0xe4, 0xeb, 0xec, 0xed, 0xf4, 0xfc, 0xfd];

const forms = new Map<string, Form[]>();
function add(code: number, text: string, bytes: number, cycles: string, flags = '', prefix = '') {
  const [mnemonic] = text.split(' ');
  const list = forms.get(mnemonic) ?? [];
  forms.set(mnemonic, list);
  const operands = text.slice(mnemonic.length + 1);
  list.push({
    syntax: text,
    mode: operands || 'implied',
    hex: prefix + hex2(code),
    bytes: String(bytes),
    cycles,
    flags: flagString(FLAGS, flags),
  });
}

const t = (n: number) => `${n}T (${n / 4}M)`;
const branch = (taken: number, not: number) => `${taken}T taken, ${not}T not taken`;

for (let op = 0; op < 256; op++) {
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
  if (UNDEFINED.includes(op) || op === 0xcb) continue;
  if (x === 0) {
    if (z === 0) {
      if (y === 0) add(op, 'nop', 1, t(4));
      else if (y === 1) add(op, 'ld [n16], sp', 3, t(20));
      else if (y === 2) add(op, 'stop', 2, t(4));
      else if (y === 3) add(op, 'jr e8', 2, t(12));
      else add(op, `jr ${CC[y - 4]}, e8`, 2, branch(12, 8));
    } else if (z === 1) {
      if (q === 0) add(op, `ld ${RP[p]}, n16`, 3, t(12));
      else add(op, `add hl, ${RP[p]}`, 1, t(8), 'N0 H C');
    } else if (z === 2) {
      const mem = ['[bc]', '[de]', '[hl+]', '[hl-]'][p];
      add(op, q === 0 ? `ld ${mem}, a` : `ld a, ${mem}`, 1, t(8));
    } else if (z === 3) add(op, `${q ? 'dec' : 'inc'} ${RP[p]}`, 1, t(8));
    else if (z === 4) add(op, `inc ${R[y]}`, 1, t(y === 6 ? 12 : 4), 'Z N0 H');
    else if (z === 5) add(op, `dec ${R[y]}`, 1, t(y === 6 ? 12 : 4), 'Z N1 H');
    else if (z === 6) add(op, `ld ${R[y]}, n8`, 2, t(y === 6 ? 12 : 8));
    else {
      const [name, flags] = [['rlca', 'Z0 N0 H0 C'], ['rrca', 'Z0 N0 H0 C'], ['rla', 'Z0 N0 H0 C'], ['rra', 'Z0 N0 H0 C'],
        ['daa', 'Z H0 C'], ['cpl', 'N1 H1'], ['scf', 'N0 H0 C1'], ['ccf', 'N0 H0 C']][y];
      add(op, name, 1, t(4), flags);
    }
  } else if (x === 1) {
    if (op === 0x76) add(op, 'halt', 1, t(4));
    else add(op, `ld ${R[y]}, ${R[z]}`, 1, t(y === 6 || z === 6 ? 8 : 4));
  } else if (x === 2) add(op, `${ALU[y]} a, ${R[z]}`, 1, t(z === 6 ? 8 : 4), ALU_FLAGS[y]);
  else {
    if (z === 0) {
      if (y < 4) add(op, `ret ${CC[y]}`, 1, branch(20, 8));
      else if (y === 4) add(op, 'ldh [a8], a', 2, t(12));
      else if (y === 5) add(op, 'add sp, e8', 2, t(16), 'Z0 N0 H C');
      else if (y === 6) add(op, 'ldh a, [a8]', 2, t(12));
      else add(op, 'ld hl, sp+e8', 2, t(12), 'Z0 N0 H C');
    } else if (z === 1) {
      if (q === 0) add(op, `pop ${RP2[p]}`, 1, t(12), p === 3 ? 'Z N H C' : '');
      else if (p === 0) add(op, 'ret', 1, t(16));
      else if (p === 1) add(op, 'reti', 1, t(16));
      else if (p === 2) add(op, 'jp hl', 1, t(4));
      else add(op, 'ld sp, hl', 1, t(8));
    } else if (z === 2) {
      if (y < 4) add(op, `jp ${CC[y]}, n16`, 3, branch(16, 12));
      else if (y === 4) add(op, 'ldh [c], a', 1, t(8));
      else if (y === 5) add(op, 'ld [n16], a', 3, t(16));
      else if (y === 6) add(op, 'ldh a, [c]', 1, t(8));
      else add(op, 'ld a, [n16]', 3, t(16));
    } else if (z === 3) add(op, ['jp n16', '', '', '', '', '', 'di', 'ei'][y], y === 0 ? 3 : 1, t(y === 0 ? 16 : 4));
    else if (z === 4) add(op, `call ${CC[y]}, n16`, 3, branch(24, 12));
    else if (z === 5) {
      if (q === 0) add(op, `push ${RP2[p]}`, 1, t(16));
      else add(op, 'call n16', 3, t(24));
    } else if (z === 6) add(op, `${ALU[y]} a, n8`, 2, t(8), ALU_FLAGS[y]);
    else add(op, `rst $${hex2(y * 8)}`, 1, t(16));
  }
}

for (let op = 0; op < 256; op++) {
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, mem = z === 6;
  if (x === 0) add(op, `${ROT[y]} ${R[z]}`, 2, t(mem ? 16 : 8), y === 6 ? 'Z N0 H0 C0' : 'Z N0 H0 C', 'CB ');
  else if (x === 1) add(op, `bit ${y}, ${R[z]}`, 2, t(mem ? 12 : 8), 'Z N0 H1', 'CB ');
  else add(op, `${x === 2 ? 'res' : 'set'} ${y}, ${R[z]}`, 2, t(mem ? 16 : 8), '', 'CB ');
}

// mnemonic | full name | category | description | operation | example ; example | gotcha
const PROSE = `
ld|Load|Load/Store|Copies a value from the right operand to the left one. It is the only general-purpose move on this CPU.|dest <- source; [hl+] and [hl-] then add or subtract 1 from HL|ld a, [de] ; ld [hl+], a|There is no memory-to-memory move: go through a register. ld [hl], [hl] does not exist; that opcode is HALT.
ldh|Load High|Load/Store|A shorter, faster load between A and the $FF00-$FFFF page, where the hardware registers and HRAM live.|A <- [$FF00+n]  or  [$FF00+n] <- A|ldh a, [$FF44] ; ldh [$FF40], a|Only A can be used, and only addresses $FF00-$FFFF.
jp|Jump|Branch|Jumps to any address, always or when a condition holds.|PC <- address|jp Start ; jp nz, Loop|jp hl jumps to the address in HL itself; it does not read memory.
jr|Jump Relative|Branch|A short jump within -128..+127 bytes of the next instruction. One byte smaller than jp.|PC <- PC + signed offset|jr nz, .clearVram ; jr Loop|The assembler errors if the target is too far away; use jp then.
call|Call|Branch|Pushes the return address and jumps to a subroutine.|[--SP] <- PC; PC <- address|call WaitVBlank ; call nz, Update|SP must point at RAM before the first call.
ret|Return|Branch|Returns from a subroutine by popping the address into PC.|PC <- [SP++]|ret ; ret z|Push and pop must balance, or ret jumps somewhere random.
reti|Return and Enable Interrupts|Branch|Returns from an interrupt handler and turns interrupts back on at once.|PC <- [SP++]; IME <- 1|reti|Use this instead of ei then ret at the end of a handler.
rst|Restart|Branch|A one-byte call to one of eight fixed addresses in the first page of ROM.|[--SP] <- PC; PC <- vector|rst $38|Unused ROM is often $FF, which is rst $38: a runaway program loops there.
add|Add|Arithmetic|Adds the source to A, or a 16-bit pair to HL, or a signed byte to SP.|dest <- dest + source|add a, b ; add hl, de|add hl, rr leaves Z unchanged. add sp, e8 always clears Z.
adc|Add with Carry|Arithmetic|Adds the source and the carry flag to A. Used for multi-byte sums.|A <- A + source + C|adc a, d ; adc a, 0|Clear or set carry deliberately before the low byte: use add for it.
sub|Subtract|Arithmetic|Subtracts the source from A.|A <- A - source|sub a, 8 ; sub b|C means a borrow happened (the result went below zero).
sbc|Subtract with Carry|Arithmetic|Subtracts the source and the carry flag from A, for multi-byte subtraction.|A <- A - source - C|sbc a, d|sbc a, a gives $00 or $FF depending on carry.
cp|Compare|Arithmetic|Subtracts the source from A only to set flags; A is not changed.|flags <- A - source|cp 144 ; cp b|Z means equal; C means A is smaller than the value.
and|Bitwise AND|Bitwise|Keeps only the bits set in both A and the source.|A <- A & source|and a, $0F ; and a|and a is a quick way to test A for zero.
or|Bitwise OR|Bitwise|Sets every bit that is set in A or the source.|A <- A OR source|or c ; or a, $80|ld a, b then or c is the usual test for BC = 0.
xor|Bitwise XOR|Bitwise|Flips the bits of A that are set in the source.|A <- A ^ source|xor a ; xor a, $FF|xor a is the one-byte way to set A to 0, but it also changes the flags.
inc|Increment|Arithmetic|Adds 1 to a register, register pair or the byte at HL.|x <- x + 1|inc hl ; inc [hl]|The 16-bit form sets no flags, and no form changes C.
dec|Decrement|Arithmetic|Subtracts 1 from a register, register pair or the byte at HL.|x <- x - 1|dec b ; dec bc|dec bc sets no flags: test with ld a, b then or c.
push|Push|Stack|Puts a register pair on the stack.|SP <- SP - 2; [SP] <- rr|push bc|Pop in the reverse order.
pop|Pop|Stack|Takes a register pair off the stack.|rr <- [SP]; SP <- SP + 2|pop hl|pop af overwrites the flags; the low four bits of F stay 0.
nop|No Operation|System|Does nothing for one machine cycle.|none|nop|The cartridge entry point at $100 usually starts with nop then jp.
halt|Halt|System|Sleeps the CPU until an interrupt is pending, saving battery.|wait for IE & IF != 0|halt|HALT bug: with IME=0 and an interrupt already pending, the next byte is read twice.
stop|Stop|System|Very low power mode, and on Game Boy Color the way to switch CPU speed.|stop clock until button press|stop|It is two bytes long and behaves badly if used carelessly; prefer halt.
di|Disable Interrupts|System|Turns interrupt handling off immediately.|IME <- 0|di|Do this before moving SP or writing code that must not be interrupted.
ei|Enable Interrupts|System|Turns interrupt handling on, after the following instruction has run.|IME <- 1 (delayed by one instruction)|ei|ei then di leaves no window for an interrupt.
daa|Decimal Adjust Accumulator|Arithmetic|Fixes A after adding or subtracting two packed BCD numbers, for on-screen scores.|A <- BCD correction of A using N, H, C|add a, b ; daa|Only meaningful directly after an add, adc, sub or sbc.
cpl|Complement|Bitwise|Inverts every bit of A.|A <- ~A|cpl|Joypad bits read 0 when pressed, so cpl is often used right after reading.
scf|Set Carry Flag|System|Sets the carry flag.|C <- 1|scf|Z is left alone.
ccf|Complement Carry Flag|System|Flips the carry flag.|C <- !C|ccf|There is no clear-carry instruction; use and a.
rlca|Rotate A Left (circular)|Bitwise|Rotates A left; bit 7 goes to both bit 0 and C.|C <- A7; A <- (A << 1) OR A7|rlca|Unlike rlc a, it always clears Z, and is one byte.
rrca|Rotate A Right (circular)|Bitwise|Rotates A right; bit 0 goes to both bit 7 and C.|C <- A0; A <- (A >> 1) OR (A0 << 7)|rrca|Always clears Z.
rla|Rotate A Left through Carry|Bitwise|Rotates A left through the carry flag.|A <- (A << 1) OR C; C <- old A7|rla|Always clears Z.
rra|Rotate A Right through Carry|Bitwise|Rotates A right through the carry flag.|A <- (A >> 1) OR (C << 7); C <- old A0|rra|Always clears Z.
rlc|Rotate Left (circular)|Bitwise|Rotates a register or [hl] left; bit 7 wraps to bit 0 and C.|C <- r7; r <- (r << 1) OR r7|rlc b|CB-prefixed: two bytes.
rrc|Rotate Right (circular)|Bitwise|Rotates right; bit 0 wraps to bit 7 and C.|C <- r0; r <- (r >> 1) OR (r0 << 7)|rrc c|CB-prefixed: two bytes.
rl|Rotate Left through Carry|Bitwise|Rotates left through carry, for multi-byte shifts.|r <- (r << 1) OR C; C <- old r7|rl d|Set up C first.
rr|Rotate Right through Carry|Bitwise|Rotates right through carry.|r <- (r >> 1) OR (C << 7); C <- old r0|rr e|Set up C first.
sla|Shift Left Arithmetic|Bitwise|Shifts left, filling bit 0 with 0. Multiplies by two.|C <- r7; r <- r << 1|sla a|add a, a does the same for A in one byte.
sra|Shift Right Arithmetic|Bitwise|Shifts right keeping the sign bit.|C <- r0; r <- (r >> 1) OR (r & $80)|sra b|For unsigned values use srl.
swap|Swap Nibbles|Bitwise|Exchanges the upper and lower four bits.|r <- (r << 4) OR (r >> 4)|swap a|Handy for showing the two digits of a byte.
srl|Shift Right Logical|Bitwise|Shifts right, filling bit 7 with 0. Unsigned divide by two.|C <- r0; r <- r >> 1|srl a|Signed values need sra.
bit|Test Bit|Bitwise|Sets Z if the chosen bit is 0.|Z <- !(r & (1 << n))|bit 2, b ; bit 7, [hl]|Z=1 means the bit is CLEAR.
res|Reset Bit|Bitwise|Clears one bit.|r <- r & ~(1 << n)|res 0, a|Flags are not touched.
set|Set Bit|Bitwise|Sets one bit.|r <- r OR (1 << n)|set 7, [hl]|Flags are not touched.
`;

const ops = new Map<string, Op>();
for (const [mnemonic, fullName, category, description, operation, examples, gotcha] of rows(PROSE))
  ops.set(mnemonic, {
    mnemonic, fullName, category, description, operation,
    examples: examples.split(' ; '), gotchas: [gotcha], forms: forms.get(mnemonic)!,
  });
// RGBDS spelling of the post-increment/decrement loads.
ops.set('ldi', ops.get('ld')!);
ops.set('ldd', ops.get('ld')!);

export const set: CpuSet = { name: 'SM83', flagNames: FLAGS, ops, common: ['ld', 'ldh', 'jr', 'jp', 'cp', 'inc', 'dec', 'xor', 'or', 'bit', 'call', 'ret'] };
