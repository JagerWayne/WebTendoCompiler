// GBA CPU (ARM7TDMI, ARMv4T): 32-bit ARM and 16-bit Thumb instruction sets.
import { flagString, rows, type CpuSet, type Form, type Op } from './types';

const FLAGS = ['N', 'Z', 'C', 'V'];
export const CONDITIONS: Record<string, string> = {
  eq: 'equal (Z=1)', ne: 'not equal (Z=0)', cs: 'carry set / unsigned >= (C=1)', hs: 'unsigned >= (C=1)',
  cc: 'carry clear / unsigned < (C=0)', lo: 'unsigned < (C=0)', mi: 'negative (N=1)', pl: 'positive or zero (N=0)',
  vs: 'overflow (V=1)', vc: 'no overflow (V=0)', hi: 'unsigned > (C=1 and Z=0)', ls: 'unsigned <= (C=0 or Z=1)',
  ge: 'signed >= (N=V)', lt: 'signed < (N!=V)', gt: 'signed > (Z=0 and N=V)', le: 'signed <= (Z=1 or N!=V)', al: 'always',
};

// mnemonic | full name | category | suffix kinds | flags when S | description | operation | example | gotcha
// suffix kinds: s (optional S), a (always sets flags, no S), ldr, str, block
const OPS = `
mov|Move|Load/Store|s|N Z C|Copies a value into a register.|Rd <- Op2|mov r0, #1 ; movs r1, r2|ARM immediates must be an 8-bit value rotated by an even amount.
mvn|Move NOT|Bitwise|s|N Z C|Copies the bitwise inverse of a value.|Rd <- ~Op2|mvn r0, r1|mvn r0, #0 loads -1.
add|Add|Arithmetic|s|N Z C V|Adds two values.|Rd <- Rn + Op2|add r0, r0, #1 ; adds r2, r0, r1|Most 16-bit Thumb forms always set flags.
adc|Add with Carry|Arithmetic|s|N Z C V|Adds with the carry flag, for 64-bit sums.|Rd <- Rn + Op2 + C|adcs r1, r1, r3|Use adds for the low word first.
sub|Subtract|Arithmetic|s|N Z C V|Subtracts the second value from the first.|Rd <- Rn - Op2|subs r2, r2, #1|C=1 means NO borrow, the opposite of some other CPUs.
sbc|Subtract with Carry|Arithmetic|s|N Z C V|Subtracts with borrow.|Rd <- Rn - Op2 - !C|sbcs r1, r1, r3|Pairs with subs on the low word.
rsb|Reverse Subtract|Arithmetic|s|N Z C V|Subtracts the first value from the second.|Rd <- Op2 - Rn|rsb r0, r1, #0|rsb rd, rm, #0 negates a number.
rsc|Reverse Subtract with Carry|Arithmetic|s|N Z C V|Reverse subtract with borrow (ARM only).|Rd <- Op2 - Rn - !C|rsc r1, r1, #0|Not available in Thumb.
neg|Negate|Arithmetic|a|N Z C V|Two's complement negation (a pseudo-instruction in ARM state).|Rd <- 0 - Rm|neg r0, r1|In ARM state the assembler emits rsb.
and|Bitwise AND|Bitwise|s|N Z C|Keeps bits set in both values.|Rd <- Rn & Op2|and r0, r0, #0xFF|Thumb has no immediate form.
orr|Bitwise OR|Bitwise|s|N Z C|Sets bits present in either value.|Rd <- Rn OR Op2|orr r0, r0, #1|Thumb has no immediate form.
eor|Exclusive OR|Bitwise|s|N Z C|Flips bits.|Rd <- Rn ^ Op2|eor r0, r0, r1|Thumb has no immediate form.
bic|Bit Clear|Bitwise|s|N Z C|Clears the bits that are set in the second value.|Rd <- Rn & ~Op2|bic r0, r0, #3|bics is bic with the S flag.
cmp|Compare|Arithmetic|a|N Z C V|Subtracts and keeps only the flags.|flags <- Rn - Op2|cmp r1, r2|Needs no S suffix.
cmn|Compare Negative|Arithmetic|a|N Z C V|Adds and keeps only the flags.|flags <- Rn + Op2|cmn r0, #1|Used to compare with a negative constant.
tst|Test Bits|Bitwise|a|N Z C|ANDs and keeps only the flags.|flags <- Rn & Op2|tst r0, #1|Z=1 means none of those bits are set.
teq|Test Equivalence|Bitwise|a|N Z C|XORs and keeps only the flags (ARM only).|flags <- Rn ^ Op2|teq r0, r1|Leaves C and V more intact than cmp.
lsl|Logical Shift Left|Bitwise|s|N Z C|Shifts left, filling with zeros.|Rd <- Rm << n|lsl r0, r1, #4|In ARM state this is mov with a shifter.
lsr|Logical Shift Right|Bitwise|s|N Z C|Shifts right, filling with zeros.|Rd <- Rm >>> n|lsr r0, r1, #8|Use asr for signed values.
asr|Arithmetic Shift Right|Bitwise|s|N Z C|Shifts right keeping the sign.|Rd <- Rm >> n|asr r0, r1, #2|Rounds toward minus infinity, unlike division.
ror|Rotate Right|Bitwise|s|N Z C|Rotates bits right.|Rd <- rotate(Rm, n)|ror r0, r1, #8|There is no rol: rotate right by 32 - n.
mul|Multiply|Arithmetic|s|N Z|Multiplies two registers, keeping the low 32 bits.|Rd <- Rm * Rs|mul r0, r1, r2|In ARM state Rd must differ from Rm.
mla|Multiply Accumulate|Arithmetic|s|N Z|Multiplies and adds.|Rd <- Rm * Rs + Rn|mla r0, r1, r2, r3|ARM state only.
umull|Unsigned Multiply Long|Arithmetic|s|N Z|64-bit unsigned product.|RdHi:RdLo <- Rm * Rs|umull r0, r1, r2, r3|ARM state only.
smull|Signed Multiply Long|Arithmetic|s|N Z|64-bit signed product.|RdHi:RdLo <- Rm * Rs|smull r0, r1, r2, r3|ARM state only.
umlal|Unsigned Multiply Accumulate Long|Arithmetic|s|N Z|Adds a 64-bit unsigned product.|RdHi:RdLo += Rm * Rs|umlal r0, r1, r2, r3|ARM state only.
smlal|Signed Multiply Accumulate Long|Arithmetic|s|N Z|Adds a 64-bit signed product.|RdHi:RdLo += Rm * Rs|smlal r0, r1, r2, r3|ARM state only.
ldr|Load Register|Load/Store|ldr||Loads a word, byte or halfword from memory.|Rd <- [address]|ldr r0, [r1, #4] ; ldr r0, =0x04000000|Unaligned word loads rotate the data; they do not fault.
str|Store Register|Load/Store|str||Stores a word, byte or halfword.|[address] <- Rd|str r0, [r1] ; strh r2, [r3, #2]|VRAM ignores or duplicates byte writes: use strh.
ldm|Load Multiple|Load/Store|block||Loads several registers from consecutive words.|regs <- [Rn], ...|ldmia r0!, {r1-r3}|Order in memory follows register number, not the order written.
stm|Store Multiple|Load/Store|block||Stores several registers.|[Rn], ... <- regs|stmia r0!, {r1-r3}|The ! writes the final address back to Rn.
push|Push|Stack|||Saves registers on the full-descending stack.|SP -= 4n; [SP] <- regs|push {r4, lr}|Thumb push can include lr but not pc.
pop|Pop|Stack|||Restores registers from the stack.|regs <- [SP]; SP += 4n|pop {r4, pc}|On ARMv4T, popping into pc does not switch to ARM state: use bx.
swp|Swap|Load/Store|||Atomically exchanges a register with memory (ARM only).|Rd <- [Rn]; [Rn] <- Rm|swp r0, r1, [r2]|Also swpb for bytes.
b|Branch|Branch|||Jumps to a label, optionally on a condition.|PC <- target|b loop ; beq done|Thumb conditional branches reach only about +/-256 bytes.
bl|Branch with Link|Branch|||Calls a subroutine, saving the return address in LR.|LR <- next; PC <- target|bl vsync|In Thumb it is two halfwords.
bx|Branch and Exchange|Branch|||Jumps to a register and switches ARM/Thumb state from its lowest bit.|T <- Rm[0]; PC <- Rm & ~1|bx lr|This is how ARM startup code enters Thumb main.
swi|Software Interrupt|System|||Calls a BIOS function.|enter supervisor mode|swi 0x05|On GBA, ARM state puts the function number in bits 16-23. Also written svc.
mrs|Move from Status Register|System|||Reads CPSR or SPSR (ARM only).|Rd <- CPSR|mrs r0, cpsr|Cannot be done directly from Thumb.
msr|Move to Status Register|System|||Writes CPSR or SPSR (ARM only).|CPSR <- value|msr cpsr_c, r0|User mode cannot change the mode bits.
nop|No Operation|System|||A pseudo-instruction that does nothing.|none|nop|Assembles to mov r8, r8 (Thumb) or mov r0, r0 (ARM).
adr|Load PC-relative Address|Load/Store|||Pseudo-instruction: puts a nearby label's address in a register.|Rd <- PC + offset|adr r0, table|The label must be close; otherwise use ldr rd, =label.
`;

const DP = 'cond 00 I opcode S Rn Rd operand2';
type F = [syntax: string, sample: string, pattern: string, cycles: string];
const S1 = '1S (+1I for a register-specified shift; +1S+1N if Rd is PC)';
const dp3 = (m: string): F[] => [[`${m} Rd, Rn, #imm`, `${m} r0, r1, #4`, DP, S1], [`${m} Rd, Rn, Rm{, shift}`, `${m} r0, r1, r2, lsl #2`, DP, S1]];
const dp2 = (m: string): F[] => [[`${m} Rn, #imm`, `${m} r0, #4`, DP, S1], [`${m} Rn, Rm{, shift}`, `${m} r0, r1`, DP, S1]];
const mem = (m: string): F[] => [
  [`${m} Rd, [Rn{, #offset}]`, `${m} r0, [r1, #4]`, 'cond 01 I P U B W L Rn Rd offset', m === 'ldr' ? '1S+1N+1I' : '2N'],
  [`${m} Rd, [Rn, Rm{, shift}]`, `${m} r0, [r1, r2]`, 'cond 01 I P U B W L Rn Rd offset', m === 'ldr' ? '1S+1N+1I' : '2N'],
  [`${m} Rd, [Rn], #offset`, `${m} r0, [r1], #4`, 'cond 01 I P U B W L Rn Rd offset', m === 'ldr' ? '1S+1N+1I' : '2N'],
  [`${m}h Rd, [Rn{, #offset}]`, `${m}h r0, [r1, #2]`, 'cond 000 P U 1 W L Rn Rd off 1011 off', m === 'ldr' ? '1S+1N+1I' : '2N'],
];
const mull = (m: string): F[] => [[`${m} RdLo, RdHi, Rm, Rs`, `${m} r0, r1, r2, r3`, 'cond 0000 1 U A S RdHi RdLo Rs 1001 Rm', '1S+mI+1I']];
const block = (m: string): F[] => [[`${m}{mode} Rn{!}, {reglist}`, `${m}ia r0!, {r1, r2}`, 'cond 100 P U S W L Rn reglist', m === 'ldm' ? 'nS+1N+1I' : '(n-1)S+2N']];

const ARM: Record<string, F[]> = {
  mov: [['mov Rd, #imm', 'mov r0, #1', DP, S1], ['mov Rd, Rm{, shift}', 'mov r0, r1, lsr #3', DP, S1]],
  mvn: [['mvn Rd, #imm', 'mvn r0, #0', DP, S1], ['mvn Rd, Rm{, shift}', 'mvn r0, r1', DP, S1]],
  add: dp3('add'), adc: dp3('adc'), sub: dp3('sub'), sbc: dp3('sbc'), rsb: dp3('rsb'), rsc: dp3('rsc'),
  and: dp3('and'), orr: dp3('orr'), eor: dp3('eor'), bic: dp3('bic'),
  cmp: dp2('cmp'), cmn: dp2('cmn'), tst: dp2('tst'), teq: dp2('teq'),
  neg: [['neg Rd, Rm', 'neg r0, r1', DP, '1S']],
  lsl: [['lsl Rd, Rm, #n', 'lsl r0, r1, #4', DP, S1], ['lsl Rd, Rm, Rs', 'lsl r0, r1, r2', DP, '1S+1I']],
  lsr: [['lsr Rd, Rm, #n', 'lsr r0, r1, #4', DP, S1], ['lsr Rd, Rm, Rs', 'lsr r0, r1, r2', DP, '1S+1I']],
  asr: [['asr Rd, Rm, #n', 'asr r0, r1, #4', DP, S1], ['asr Rd, Rm, Rs', 'asr r0, r1, r2', DP, '1S+1I']],
  ror: [['ror Rd, Rm, #n', 'ror r0, r1, #4', DP, S1], ['ror Rd, Rm, Rs', 'ror r0, r1, r2', DP, '1S+1I']],
  mul: [['mul Rd, Rm, Rs', 'mul r0, r1, r2', 'cond 000000 A S Rd Rn Rs 1001 Rm', '1S+mI']],
  mla: [['mla Rd, Rm, Rs, Rn', 'mla r0, r1, r2, r3', 'cond 000000 A S Rd Rn Rs 1001 Rm', '1S+(m+1)I']],
  umull: mull('umull'), smull: mull('smull'), umlal: mull('umlal'), smlal: mull('smlal'),
  ldr: [...mem('ldr'), ['ldr Rd, =value', 'ldr r0, =0x04000000', 'pseudo: mov or PC-relative ldr', '1S+1N+1I'],
    ['ldrsb Rd, [Rn{, #offset}]', 'ldrsb r0, [r1]', 'cond 000 P U 1 W 1 Rn Rd off 1101 off', '1S+1N+1I']],
  str: mem('str'), ldm: block('ldm'), stm: block('stm'),
  push: [['push {reglist}', 'push {r4, lr}', 'stmdb sp!, reglist', '(n-1)S+2N']],
  pop: [['pop {reglist}', 'pop {r4, lr}', 'ldmia sp!, reglist', 'nS+1N+1I']],
  swp: [['swp Rd, Rm, [Rn]', 'swp r0, r1, [r2]', 'cond 00010 B 00 Rn Rd 00001001 Rm', '1S+2N+1I']],
  b: [['b label', 'b .', 'cond 1010 offset24', '2S+1N']],
  bl: [['bl label', 'bl .', 'cond 1011 offset24', '2S+1N']],
  bx: [['bx Rm', 'bx lr', 'cond 0001 0010 1111 1111 1111 0001 Rm', '2S+1N']],
  swi: [['swi comment24', 'swi 0x50000', 'cond 1111 comment24', '2S+1N']],
  mrs: [['mrs Rd, CPSR|SPSR', 'mrs r0, cpsr', 'cond 00010 R 001111 Rd 000000000000', '1S']],
  msr: [['msr CPSR|SPSR{_fields}, Rm', 'msr cpsr_c, r0', 'cond 00 I 10 R 10 mask 1111 operand', '1S']],
  nop: [['nop', 'nop', 'mov r0, r0', '1S']],
  adr: [['adr Rd, label', 'adr r0, .', 'add/sub Rd, PC, #imm', '1S']],
};

const alu = (m: string, code: string): F[] => [[`${m} Rd, Rm`, `${m}s r0, r1`, `010000 ${code} Rm Rd`, '1S']];
const shift = (m: string, code: string, reg: string): F[] => [
  [`${m} Rd, Rm, #n`, `${m}s r0, r1, #4`, `000 ${code} imm5 Rm Rd`, '1S'], [`${m} Rd, Rs`, `${m}s r0, r1`, `010000 ${reg} Rs Rd`, '1S+1I']];

const THUMB: Record<string, F[]> = {
  mov: [['mov Rd, #imm8', 'movs r0, #1', '00100 Rd imm8', '1S'], ['mov Rd, Rm', 'mov r0, r8', '010001 10 H1 H2 Rm Rd', '1S']],
  add: [['add Rd, Rn, Rm', 'adds r0, r1, r2', '0001100 Rm Rn Rd', '1S'], ['add Rd, Rn, #imm3', 'adds r0, r1, #3', '0001110 imm3 Rn Rd', '1S'],
    ['add Rd, #imm8', 'adds r0, #200', '00110 Rd imm8', '1S'], ['add Rd, Rm', 'add r0, r8', '010001 00 H1 H2 Rm Rd', '1S'],
    ['add Rd, sp, #imm', 'add r0, sp, #8', '10101 Rd imm8', '1S'], ['add sp, #imm', 'add sp, #16', '10110000 0 imm7', '1S']],
  sub: [['sub Rd, Rn, Rm', 'subs r0, r1, r2', '0001101 Rm Rn Rd', '1S'], ['sub Rd, Rn, #imm3', 'subs r0, r1, #3', '0001111 imm3 Rn Rd', '1S'],
    ['sub Rd, #imm8', 'subs r0, #200', '00111 Rd imm8', '1S'], ['sub sp, #imm', 'sub sp, #16', '10110000 1 imm7', '1S']],
  cmp: [['cmp Rn, #imm8', 'cmp r0, #4', '00101 Rn imm8', '1S'], ['cmp Rn, Rm', 'cmp r0, r1', '010000 1010 Rm Rn', '1S']],
  and: alu('and', '0000'), eor: alu('eor', '0001'), adc: alu('adc', '0101'), sbc: alu('sbc', '0110'), tst: [['tst Rn, Rm', 'tst r0, r1', '010000 1000 Rm Rn', '1S']],
  cmn: [['cmn Rn, Rm', 'cmn r0, r1', '010000 1011 Rm Rn', '1S']], orr: alu('orr', '1100'), bic: alu('bic', '1110'), mvn: alu('mvn', '1111'),
  neg: [['neg Rd, Rm', 'negs r0, r1', '010000 1001 Rm Rd', '1S']],
  rsb: [['rsb Rd, Rm, #0', 'rsbs r0, r1, #0', '010000 1001 Rm Rd', '1S']],
  mul: [['mul Rd, Rm', 'muls r0, r1', '010000 1101 Rm Rd', '1S+mI']],
  lsl: shift('lsl', '00', '0010'), lsr: shift('lsr', '01', '0011'), asr: shift('asr', '10', '0100'), ror: [['ror Rd, Rs', 'rors r0, r1', '010000 0111 Rs Rd', '1S+1I']],
  ldr: [['ldr Rd, [Rn, #imm]', 'ldr r0, [r1, #4]', '01101 imm5 Rn Rd', '1S+1N+1I'], ['ldr Rd, [Rn, Rm]', 'ldr r0, [r1, r2]', '0101100 Rm Rn Rd', '1S+1N+1I'],
    ['ldr Rd, [pc, #imm]', 'ldr r0, [pc, #8]', '01001 Rd imm8', '1S+1N+1I'], ['ldr Rd, [sp, #imm]', 'ldr r0, [sp, #8]', '10011 Rd imm8', '1S+1N+1I'],
    ['ldr Rd, =value', 'ldr r0, =0x04000000', 'pseudo: PC-relative ldr', '1S+1N+1I'], ['ldrb Rd, [Rn, #imm]', 'ldrb r0, [r1, #1]', '01111 imm5 Rn Rd', '1S+1N+1I'],
    ['ldrh Rd, [Rn, #imm]', 'ldrh r0, [r1, #2]', '10001 imm5 Rn Rd', '1S+1N+1I'], ['ldrsb Rd, [Rn, Rm]', 'ldrsb r0, [r1, r2]', '0101011 Rm Rn Rd', '1S+1N+1I'],
    ['ldrsh Rd, [Rn, Rm]', 'ldrsh r0, [r1, r2]', '0101111 Rm Rn Rd', '1S+1N+1I']],
  str: [['str Rd, [Rn, #imm]', 'str r0, [r1, #4]', '01100 imm5 Rn Rd', '2N'], ['str Rd, [Rn, Rm]', 'str r0, [r1, r2]', '0101000 Rm Rn Rd', '2N'],
    ['str Rd, [sp, #imm]', 'str r0, [sp, #8]', '10010 Rd imm8', '2N'], ['strb Rd, [Rn, #imm]', 'strb r0, [r1, #1]', '01110 imm5 Rn Rd', '2N'],
    ['strh Rd, [Rn, #imm]', 'strh r0, [r1, #2]', '10000 imm5 Rn Rd', '2N']],
  ldm: [['ldmia Rn!, {reglist}', 'ldmia r0!, {r1, r2}', '11001 Rn reglist', 'nS+1N+1I']],
  stm: [['stmia Rn!, {reglist}', 'stmia r0!, {r1, r2}', '11000 Rn reglist', '(n-1)S+2N']],
  push: [['push {reglist{, lr}}', 'push {r4, lr}', '1011 010 R reglist', '(n-1)S+2N']],
  pop: [['pop {reglist{, pc}}', 'pop {r4, pc}', '1011 110 R reglist', 'nS+1N+1I']],
  b: [['b label', 'b .', '11100 offset11', '2S+1N'], ['b{cond} label', 'beq .', '1101 cond offset8', '2S+1N if taken, 1S if not']],
  bl: [['bl label', 'bl .', '11110 offset_hi, 11111 offset_lo', '3S+1N']],
  bx: [['bx Rm', 'bx lr', '010001 11 0 H2 Rm 000', '2S+1N']],
  swi: [['swi imm8', 'swi 5', '11011111 imm8', '2S+1N']],
  nop: [['nop', 'nop', '0100011011000000 (mov r8, r8)', '1S']],
  adr: [['adr Rd, label', 'adr r0, .+4', '10100 Rd imm8', '1S']],
};

function build(): Map<string, Op> {
  const ops = new Map<string, Op>();
  const conditions = ['', ...Object.keys(CONDITIONS)];
  for (const [mnemonic, fullName, category, kind, flags, description, operation, example, gotcha] of rows(OPS)) {
    const forms: Form[] = [];
    for (const [state, table] of [['thumb', THUMB], ['arm', ARM]] as const)
      for (const [syntax, sample, pattern, cycles] of table[mnemonic] ?? []) {
        // Most 16-bit data operations set the flags even without an S in the syntax.
        const sets = kind === 'a' || (state === 'thumb' && kind === 's' && /s$/.test(sample.split(' ')[0]));
        forms.push({
          syntax, sample, cycles, state, hex: pattern,
          mode: state === 'arm' ? 'ARM' : 'Thumb',
          bytes: state === 'arm' ? '4' : mnemonic === 'bl' ? '4' : '2',
          flags: flags ? flagString(FLAGS, flags).replace(/\*/g, sets ? '*' : '?') : '----',
        });
      }
    const op: Op = { mnemonic, fullName, category, description, operation, examples: example.split(' ; '), gotchas: [gotcha], forms };

    // Pre-expand every condition and suffix spelling so lookups stay a single Map get.
    const suffixes = kind === 's' ? ['', 's'] : kind === 'ldr' ? ['', 'b', 'h', 'sb', 'sh', 't', 'bt']
      : kind === 'str' ? ['', 'b', 'h', 't', 'bt'] : kind === 'block' ? ['', 'ia', 'ib', 'da', 'db', 'fd', 'ed', 'fa', 'ea'] : mnemonic === 'swp' ? ['', 'b'] : [''];
    for (const c of conditions)
      for (const s of suffixes)
        for (const name of [mnemonic + c + s, mnemonic + s + c])
          if (!ops.has(name)) ops.set(name, op);
  }
  // Spellings that collide with a shorter mnemonic: "bls" is b+ls, "blt" is b+lt, "ble" is b+le, "bics" is bic+s.
  for (const name of ['bls', 'blt', 'ble']) ops.set(name, ops.get('b')!);
  ops.set('bics', ops.get('bic')!);
  ops.set('svc', ops.get('swi')!);
  return ops;
}

export const set: CpuSet = { name: 'ARM7TDMI', flagNames: FLAGS, ops: build(), common: ['mov', 'ldr', 'str', 'add', 'cmp', 'b', 'bl', 'bx', 'ldm', 'push', 'and', 'lsl'] };
