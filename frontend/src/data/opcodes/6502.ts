// NES CPU (Ricoh 2A03, a 6502 without decimal mode): official and commonly used undocumented opcodes.
import { flagString, rows, type CpuSet, type Form, type Op } from './types';

export const FLAGS = ['N', 'V', 'B', 'D', 'I', 'Z', 'C'];
export const SYNTAX: Record<string, [name: string, operand: string, bytes: number, sample: string]> = {
  imp: ['implied', '', 1, ''], acc: ['accumulator', 'a', 1, 'a'], imm: ['immediate', '#n8', 2, '#$12'],
  zp: ['zero page', 'n8', 2, 'z:$12'], zpx: ['zero page,X', 'n8,x', 2, 'z:$12,x'], zpy: ['zero page,Y', 'n8,y', 2, 'z:$12,y'],
  abs: ['absolute', 'n16', 3, 'a:$1234'], absx: ['absolute,X', 'n16,x', 3, 'a:$1234,x'], absy: ['absolute,Y', 'n16,y', 3, 'a:$1234,y'],
  ind: ['indirect', '(n16)', 3, '($1234)'], idx: ['(indirect,X)', '(n8,x)', 2, '($12,x)'], idy: ['(indirect),Y', '(n8),y', 2, '($12),y'],
  rel: ['relative', 'label', 2, '*+2'],
};

// mnemonic | full name | category | affected flags | mode:opcode:cycles ... (+ = one more on page cross) | description | operation | example | gotcha
const TABLE = `
adc|Add with Carry|Arithmetic|N V Z C|imm:69:2 zp:65:3 zpx:75:4 abs:6D:4 absx:7D:4+ absy:79:4+ idx:61:6 idy:71:5+|Adds a value and the carry flag to A.|A <- A + M + C|clc ; adc #5|Always clc before a single-byte add. The NES ignores decimal mode.
and|Logical AND|Bitwise|N Z|imm:29:2 zp:25:3 zpx:35:4 abs:2D:4 absx:3D:4+ absy:39:4+ idx:21:6 idy:31:5+|Keeps only bits set in both A and the value.|A <- A & M|and #$0F|Use it to mask off bits you do not care about.
asl|Arithmetic Shift Left|Bitwise|N Z C|acc:0A:2 zp:06:5 zpx:16:6 abs:0E:6 absx:1E:7|Shifts left one bit; bit 7 goes to carry.|C <- M7; M <- M << 1|asl a|Multiplies by two.
bcc|Branch if Carry Clear|Branch||rel:90:2|Branches when C is 0 (after cmp: A is smaller).|if C = 0: PC <- target|bcc less|Branches reach only -128..+127 bytes.
bcs|Branch if Carry Set|Branch||rel:B0:2|Branches when C is 1 (after cmp: A is greater or equal).|if C = 1: PC <- target|bcs atLeast|For signed comparisons carry is not enough.
beq|Branch if Equal|Branch||rel:F0:2|Branches when Z is 1.|if Z = 1: PC <- target|beq done|Z reflects the last instruction that touched it, not necessarily your cmp.
bit|Test Bits|Bitwise|N V Z|zp:24:3 abs:2C:4|Sets Z from A AND memory, and copies bits 7 and 6 of memory into N and V.|Z <- !(A & M); N <- M7; V <- M6|bit $2002|A is unchanged. Reading $2002 this way also resets the PPU latch.
bmi|Branch if Minus|Branch||rel:30:2|Branches when N is 1.|if N = 1: PC <- target|bmi negative|N is just bit 7 of the last result.
bne|Branch if Not Equal|Branch||rel:D0:2|Branches when Z is 0.|if Z = 0: PC <- target|dex ; bne loop|The usual way to close a countdown loop.
bpl|Branch if Plus|Branch||rel:10:2|Branches when N is 0.|if N = 0: PC <- target|bpl wait|Used to wait for the VBlank bit of $2002.
brk|Force Interrupt|System|B1 I1|imp:00:7|Software interrupt through the IRQ vector.|push PC+2, push P; PC <- ($FFFE)|brk|It skips one padding byte on return.
bvc|Branch if Overflow Clear|Branch||rel:50:2|Branches when V is 0.|if V = 0: PC <- target|bvc ok|V is set by adc, sbc and bit only.
bvs|Branch if Overflow Set|Branch||rel:70:2|Branches when V is 1.|if V = 1: PC <- target|bvs hit|Often paired with bit to watch sprite-zero hit.
clc|Clear Carry|System|C0|imp:18:2|Clears the carry flag.|C <- 0|clc|Do this before adc.
cld|Clear Decimal|System|D0|imp:D8:2|Clears decimal mode.|D <- 0|cld|The 2A03 has no decimal mode, but clearing it is good practice.
cli|Clear Interrupt Disable|System|I0|imp:58:2|Allows IRQs again.|I <- 0|cli|NMI cannot be masked.
clv|Clear Overflow|System|V0|imp:B8:2|Clears the overflow flag.|V <- 0|clv|There is no matching set-overflow instruction.
cmp|Compare Accumulator|Arithmetic|N Z C|imm:C9:2 zp:C5:3 zpx:D5:4 abs:CD:4 absx:DD:4+ absy:D9:4+ idx:C1:6 idy:D1:5+|Compares A with a value by subtracting without storing.|flags <- A - M|cmp #32|C set means A >= M.
cpx|Compare X|Arithmetic|N Z C|imm:E0:2 zp:E4:3 abs:EC:4|Compares X with a value.|flags <- X - M|cpx #32|Has no indexed forms.
cpy|Compare Y|Arithmetic|N Z C|imm:C0:2 zp:C4:3 abs:CC:4|Compares Y with a value.|flags <- Y - M|cpy #8|Has no indexed forms.
dec|Decrement Memory|Arithmetic|N Z|zp:C6:5 zpx:D6:6 abs:CE:6 absx:DE:7|Subtracts one from a byte in memory.|M <- M - 1|dec lives|There is no dec a; use sec then sbc #1.
dex|Decrement X|Arithmetic|N Z|imp:CA:2|Subtracts one from X.|X <- X - 1|dex|Wraps from 0 to $FF.
dey|Decrement Y|Arithmetic|N Z|imp:88:2|Subtracts one from Y.|Y <- Y - 1|dey|Wraps from 0 to $FF.
eor|Exclusive OR|Bitwise|N Z|imm:49:2 zp:45:3 zpx:55:4 abs:4D:4 absx:5D:4+ absy:59:4+ idx:41:6 idy:51:5+|Flips the bits of A that are set in the value.|A <- A ^ M|eor #$FF|eor #$FF then adding 1 negates a number.
inc|Increment Memory|Arithmetic|N Z|zp:E6:5 zpx:F6:6 abs:EE:6 absx:FE:7|Adds one to a byte in memory.|M <- M + 1|inc px|There is no inc a on the 6502.
inx|Increment X|Arithmetic|N Z|imp:E8:2|Adds one to X.|X <- X + 1|inx|Wraps from $FF to 0, setting Z.
iny|Increment Y|Arithmetic|N Z|imp:C8:2|Adds one to Y.|Y <- Y + 1|iny|Wraps from $FF to 0.
jmp|Jump|Branch||abs:4C:3 ind:6C:5|Continues at another address.|PC <- address|jmp forever|jmp ($xxFF) reads its high byte from $xx00: the page-wrap bug.
jsr|Jump to Subroutine|Branch||abs:20:6|Calls a subroutine.|push PC+2; PC <- address|jsr readPad|The stack is only 256 bytes at $0100.
lda|Load Accumulator|Load/Store|N Z|imm:A9:2 zp:A5:3 zpx:B5:4 abs:AD:4 absx:BD:4+ absy:B9:4+ idx:A1:6 idy:B1:5+|Loads a byte into A.|A <- M|lda #$3F ; lda palette,x|Without # the number is an address, not a value.
ldx|Load X|Load/Store|N Z|imm:A2:2 zp:A6:3 zpy:B6:4 abs:AE:4 absy:BE:4+|Loads a byte into X.|X <- M|ldx #$FF|Indexes with Y, not X.
ldy|Load Y|Load/Store|N Z|imm:A0:2 zp:A4:3 zpx:B4:4 abs:AC:4 absx:BC:4+|Loads a byte into Y.|Y <- M|ldy #0|Indexes with X.
lsr|Logical Shift Right|Bitwise|N0 Z C|acc:4A:2 zp:46:5 zpx:56:6 abs:4E:6 absx:5E:7|Shifts right one bit; bit 0 goes to carry.|C <- M0; M <- M >> 1|lsr a|Divides unsigned values by two.
nop|No Operation|System||imp:EA:2|Does nothing for two cycles.|none|nop|Used for timing.
ora|Logical OR|Bitwise|N Z|imm:09:2 zp:05:3 zpx:15:4 abs:0D:4 absx:1D:4+ absy:19:4+ idx:01:6 idy:11:5+|Sets bits of A that are set in the value.|A <- A OR M|ora #$80|Use it to switch individual bits on.
pha|Push Accumulator|Stack||imp:48:3|Saves A on the stack.|[$0100+SP--] <- A|pha|Balance with pla before rts.
php|Push Processor Status|Stack||imp:08:3|Saves the flags on the stack.|push P|php|B is pushed as 1.
pla|Pull Accumulator|Stack|N Z|imp:68:4|Restores A from the stack.|A <- [$0100+ ++SP]|pla|Changes N and Z.
plp|Pull Processor Status|Stack|all|imp:28:4|Restores the flags from the stack.|P <- pull|plp|Overwrites every flag.
rol|Rotate Left|Bitwise|N Z C|acc:2A:2 zp:26:5 zpx:36:6 abs:2E:6 absx:3E:7|Rotates left through carry.|M <- (M << 1) OR C; C <- old M7|rol pad|Handy for shifting controller bits into a variable.
ror|Rotate Right|Bitwise|N Z C|acc:6A:2 zp:66:5 zpx:76:6 abs:6E:6 absx:7E:7|Rotates right through carry.|M <- (M >> 1) OR (C << 7); C <- old M0|ror a|Set carry as you need it first.
rti|Return from Interrupt|Branch|all|imp:40:6|Returns from NMI or IRQ, restoring flags.|P <- pull; PC <- pull|rti|Save and restore A, X, Y yourself.
rts|Return from Subroutine|Branch||imp:60:6|Returns from jsr.|PC <- pull + 1|rts|The stack must be balanced.
sbc|Subtract with Carry|Arithmetic|N V Z C|imm:E9:2 zp:E5:3 zpx:F5:4 abs:ED:4 absx:FD:4+ absy:F9:4+ idx:E1:6 idy:F1:5+|Subtracts a value and the inverted carry from A.|A <- A - M - (1 - C)|sec ; sbc speed|Always sec before a single-byte subtract.
sec|Set Carry|System|C1|imp:38:2|Sets the carry flag.|C <- 1|sec|Do this before sbc.
sed|Set Decimal|System|D1|imp:F8:2|Sets decimal mode.|D <- 1|sed|No effect on NES arithmetic.
sei|Set Interrupt Disable|System|I1|imp:78:2|Blocks IRQs.|I <- 1|sei|Usually the first instruction after reset.
sta|Store Accumulator|Load/Store||zp:85:3 zpx:95:4 abs:8D:4 absx:9D:5 absy:99:5 idx:81:6 idy:91:6|Writes A to memory.|M <- A|sta $2007|Indexed stores always take the extra cycle. There is no sta #value.
stx|Store X|Load/Store||zp:86:3 zpy:96:4 abs:8E:4|Writes X to memory.|M <- X|stx $2000|Limited addressing modes.
sty|Store Y|Load/Store||zp:84:3 zpx:94:4 abs:8C:4|Writes Y to memory.|M <- Y|sty count|Limited addressing modes.
tax|Transfer A to X|Load/Store|N Z|imp:AA:2|Copies A into X.|X <- A|tax|A keeps its value.
tay|Transfer A to Y|Load/Store|N Z|imp:A8:2|Copies A into Y.|Y <- A|tay|A keeps its value.
tsx|Transfer Stack Pointer to X|Load/Store|N Z|imp:BA:2|Copies SP into X.|X <- SP|tsx|Used to inspect the stack.
txa|Transfer X to A|Load/Store|N Z|imp:8A:2|Copies X into A.|A <- X|txa|Sets N and Z from the value.
txs|Transfer X to Stack Pointer|Load/Store||imp:9A:2|Sets the stack pointer from X.|SP <- X|ldx #$FF ; txs|Unlike tsx, sets no flags.
tya|Transfer Y to A|Load/Store|N Z|imp:98:2|Copies Y into A.|A <- Y|tya|Sets N and Z.
lax|Load A and X (undocumented)|Undocumented|N Z|zp:A7:3 zpy:B7:4 abs:AF:4 absy:BF:4+ idx:A3:6 idy:B3:5+|Loads the same byte into A and X.|A, X <- M|lax $12|Undocumented: needs .setcpu "6502X". The immediate form is unstable.
sax|Store A AND X (undocumented)|Undocumented||zp:87:3 zpy:97:4 abs:8F:4 idx:83:6|Stores A AND X without changing either.|M <- A & X|sax $12|Undocumented: needs .setcpu "6502X".
dcp|Decrement and Compare (undocumented)|Undocumented|N Z C|zp:C7:5 zpx:D7:6 abs:CF:6 absx:DF:7 absy:DB:7 idx:C3:8 idy:D3:8|dec followed by cmp.|M <- M - 1; flags <- A - M|dcp count|Undocumented: needs .setcpu "6502X".
isc|Increment and Subtract (undocumented)|Undocumented|N V Z C|zp:E7:5 zpx:F7:6 abs:EF:6 absx:FF:7 absy:FB:7 idx:E3:8 idy:F3:8|inc followed by sbc.|M <- M + 1; A <- A - M - (1 - C)|isc $12|Also called ISB. Needs .setcpu "6502X".
slo|Shift Left and OR (undocumented)|Undocumented|N Z C|zp:07:5 zpx:17:6 abs:0F:6 absx:1F:7 absy:1B:7 idx:03:8 idy:13:8|asl followed by ora.|M <- M << 1; A <- A OR M|slo $12|Undocumented: needs .setcpu "6502X".
rla|Rotate Left and AND (undocumented)|Undocumented|N Z C|zp:27:5 zpx:37:6 abs:2F:6 absx:3F:7 absy:3B:7 idx:23:8 idy:33:8|rol followed by and.|M <- rol M; A <- A & M|rla $12|Undocumented: needs .setcpu "6502X".
sre|Shift Right and EOR (undocumented)|Undocumented|N Z C|zp:47:5 zpx:57:6 abs:4F:6 absx:5F:7 absy:5B:7 idx:43:8 idy:53:8|lsr followed by eor.|M <- M >> 1; A <- A ^ M|sre $12|Undocumented: needs .setcpu "6502X".
rra|Rotate Right and Add (undocumented)|Undocumented|N V Z C|zp:67:5 zpx:77:6 abs:6F:6 absx:7F:7 absy:7B:7 idx:63:8 idy:73:8|ror followed by adc.|M <- ror M; A <- A + M + C|rra $12|Undocumented: needs .setcpu "6502X".
anc|AND with Carry (undocumented)|Undocumented|N Z C|imm:0B:2|AND, then copies bit 7 into carry.|A <- A & n; C <- A7|anc #$80|Undocumented: needs .setcpu "6502X".
alr|AND then Shift Right (undocumented)|Undocumented|N0 Z C|imm:4B:2|and followed by lsr a.|A <- (A & n) >> 1|alr #$FE|Also called ASR.
arr|AND then Rotate Right (undocumented)|Undocumented|N V Z C|imm:6B:2|and followed by ror a, with unusual C and V.|A <- ror(A & n)|arr #$FF|C and V do not follow ror's rules.
axs|AND X Subtract (undocumented)|Undocumented|N Z C|imm:CB:2|Subtracts from A AND X into X.|X <- (A & X) - n|axs #8|Also called SBX.
`;

export function build6502(): Map<string, Op> {
  const ops = new Map<string, Op>();
  for (const [mnemonic, fullName, category, flags, modes, description, operation, example, gotcha] of rows(TABLE)) {
    const forms: Form[] = modes.split(' ').map((spec) => {
      const [mode, hex, cycles] = spec.split(':');
      const [name, operand, bytes, sample] = SYNTAX[mode];
      return {
        syntax: `${mnemonic} ${operand}`.trim(),
        mode: name,
        hex,
        bytes: String(bytes),
        cycles: mode === 'rel' ? '2, +1 if taken, +1 more across a page' : cycles.endsWith('+') ? `${cycles.slice(0, -1)} (+1 across a page)` : cycles,
        flags: flagString(FLAGS, flags),
        sample: `${mnemonic} ${sample}`.trim(),
      };
    });
    ops.set(mnemonic, { mnemonic, fullName, category, description, operation, examples: example.split(' ; '), gotchas: [gotcha], forms });
  }
  return ops;
}

export const set: CpuSet = { name: '6502', flagNames: FLAGS, ops: build6502(), common: ['lda', 'sta', 'ldx', 'inx', 'cmp', 'bne', 'jsr', 'rts', 'and', 'bit', 'adc', 'clc'] };
