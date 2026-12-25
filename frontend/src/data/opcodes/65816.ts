// SNES CPU (65C816). Forms come from the same opcode matrix the disassembler uses.
import { TABLE } from '../../../../shared/w65816-table';
import { build6502, FLAGS as FLAGS6502 } from './6502';
import { flagString, hex2, rows, type CpuSet, type Form, type Op } from './types';

const FLAGS = ['N', 'V', 'M', 'X', 'D', 'I', 'Z', 'C', 'E'];
const M_OPS = new Set('adc and asl bit cmp dec eor inc lda lsr ora rol ror sbc sta stz trb tsb pha pla txa tya'.split(' '));
const X_OPS = new Set('ldx ldy stx sty cpx cpy inx iny dex dey phx phy plx ply'.split(' '));
const RMW = new Set('asl lsr rol ror inc dec tsb trb'.split(' '));

// mode -> name, operand syntax, bytes, assembler sample
export const MODES: Record<string, [string, string, number, string]> = {
  imp: ['implied', '', 1, ''], acc: ['accumulator', 'a', 1, 'a'],
  imm8: ['immediate (8-bit)', '#n8', 2, '#$12'], imm_m: ['immediate (M width)', '#n8/16', 2, '#$12'], imm_x: ['immediate (X width)', '#n8/16', 2, '#$12'],
  dp: ['direct page', 'dp', 2, 'z:$12'], dpx: ['direct page,X', 'dp,x', 2, 'z:$12,x'], dpy: ['direct page,Y', 'dp,y', 2, 'z:$12,y'],
  ind: ['(direct)', '(dp)', 2, '($12)'], idx: ['(direct,X)', '(dp,x)', 2, '($12,x)'], idy: ['(direct),Y', '(dp),y', 2, '($12),y'],
  idl: ['[direct long]', '[dp]', 2, '[$12]'], idly: ['[direct long],Y', '[dp],y', 2, '[$12],y'],
  sr: ['stack relative', 'sr,s', 2, '$12,s'], sry: ['(stack relative),Y', '(sr,s),y', 2, '($12,s),y'],
  abs: ['absolute', 'addr', 3, 'a:$1234'], absx: ['absolute,X', 'addr,x', 3, 'a:$1234,x'], absy: ['absolute,Y', 'addr,y', 3, 'a:$1234,y'],
  absi: ['(absolute)', '(addr)', 3, '($1234)'], absix: ['(absolute,X)', '(addr,x)', 3, '($1234,x)'], absl: ['[absolute long]', '[addr]', 3, '[$1234]'],
  word: ['push absolute', 'addr', 3, '$1234'],
  long: ['absolute long', 'long', 4, 'f:$123456'], longx: ['absolute long,X', 'long,x', 4, 'f:$123456,x'],
  rel: ['relative', 'label', 2, '*+2'], rel16: ['relative long', 'label', 3, '*+3'], blk: ['block move', 'srcbank, destbank', 3, '#$12,#$34'],
};

const RAW: Record<string, string> = { brk: 'imm8', cop: 'imm8', wdm: 'imm8', mvp: 'blk', mvn: 'blk', per: 'rel16', brl: 'rel16' };

const READ: Record<string, number> = { dp: 3, dpx: 4, dpy: 4, abs: 4, absx: 4, absy: 4, long: 5, longx: 5, ind: 5, idl: 6, idx: 6, idy: 5, idly: 6, sr: 4, sry: 7 };
const FIXED: Record<string, string> = {
  pha: '3', phx: '3', phy: '3', phb: '3', phk: '3', php: '3', phd: '4', pla: '4', plx: '4', ply: '4', plb: '4', plp: '4', pld: '5',
  rts: '6', rtl: '6', rti: '6 (7 in native mode)', brk: '7 (8 in native mode)', cop: '7 (8 in native mode)', wdm: '2', nop: '2',
  xba: '3', xce: '2', wai: '3', stp: '3', rep: '3', sep: '3', pea: '5', pei: '6', per: '6', mvn: '7 per byte', mvp: '7 per byte',
  bra: '3 (+1 across a page in emulation mode)', brl: '4', jsl: '8',
};
const JUMPS: Record<string, string> = { 'jmp abs': '3', 'jml long': '4', 'jmp absi': '5', 'jmp absix': '6', 'jml absl': '6', 'jsr abs': '6', 'jsr absix': '8' };

function cycles(name: string, mode: string): string {
  if (FIXED[name]) return FIXED[name] + (/^(pha|pla)$/.test(name) ? ' (+1 if M=0)' : /^(phx|phy|plx|ply)$/.test(name) ? ' (+1 if X=0)' : '');
  if (JUMPS[`${name} ${mode}`]) return JUMPS[`${name} ${mode}`];
  if (mode === 'rel') return '2 (+1 if taken, +1 more across a page in emulation mode)';
  if (mode === 'imp' || mode === 'acc') return '2';
  const notes: string[] = [];
  const wide = M_OPS.has(name) ? 'M' : X_OPS.has(name) || name === 'ldx' ? 'X' : '';
  let base = mode.startsWith('imm') ? 2 : READ[mode];
  if (RMW.has(name)) base = { dp: 5, dpx: 6, abs: 6, absx: 7 }[mode]!;
  else if (/^(sta|stz)$/.test(name)) base = { ...READ, absx: 5, absy: 5, idy: 6 }[mode]!;
  if (wide) notes.push(RMW.has(name) ? '+2 if M=0' : `+1 if ${wide}=0`);
  if (/^(dp|ind|idl|idx|idy)/.test(mode)) notes.push('+1 if D low byte is not 0');
  if (/^(absx|absy|idy)$/.test(mode) && !RMW.has(name) && !/^st/.test(name)) notes.push('+1 across a page');
  return notes.length ? `${base} (${notes.join(', ')})` : String(base);
}

// mnemonic | full name | category | flags | description | operation | example | gotcha   (65C816 additions)
const EXTRA = `
bra|Branch Always|Branch||Always branches, within -128..+127 bytes.|PC <- target|bra forever|Use brl for longer distances.
brl|Branch Always Long|Branch||A relocatable jump with a 16-bit offset.|PC <- PC + offset|brl far|Stays within the current bank.
cop|Co-Processor Interrupt|System|D0 I1|A software interrupt with its own vector.|push; PC <- COP vector|cop #$00|The operand byte is free for your own use.
jml|Jump Long|Branch||Jumps to any 24-bit address, changing the program bank.|PBR:PC <- address|jml f:$808000|jmp alone never changes bank.
jsl|Jump to Subroutine Long|Branch||Calls a subroutine in any bank.|push PBR, PC; PBR:PC <- address|jsl f:$818000|Must be returned from with rtl, not rts.
mvn|Block Move Negative|Load/Store||Copies a block upward, for when the destination is below the source.|while C-- >= 0: [dest:Y++] <- [src:X++]|mvn #$7E,#$7F|C holds the byte count minus one. It changes the data bank.
mvp|Block Move Positive|Load/Store||Copies a block downward, for overlapping moves upward.|while C-- >= 0: [dest:Y--] <- [src:X--]|mvp #$7E,#$7F|X and Y point at the LAST bytes.
pea|Push Effective Address|Stack||Pushes a 16-bit constant.|push nn|pea $1234|The operand is the value pushed, not an address that gets read.
pei|Push Effective Indirect|Stack||Pushes the 16-bit word stored in the direct page.|push [dp]|pei ($12)|Always pushes two bytes.
per|Push Effective Relative|Stack||Pushes a PC-relative address, for position-independent code.|push PC + offset|per data|The offset is from the next instruction.
phb|Push Data Bank|Stack||Saves the data bank register.|push DBR|phb ; plb|One byte whatever M and X are.
phd|Push Direct Page|Stack||Saves the direct page register.|push D|phd|Two bytes.
phk|Push Program Bank|Stack||Pushes the current code bank.|push PBR|phk ; plb|phk then plb makes data come from the code's bank.
phx|Push X|Stack||Saves X.|push X|phx|1 or 2 bytes depending on X.
phy|Push Y|Stack||Saves Y.|push Y|phy|1 or 2 bytes depending on X.
plb|Pull Data Bank|Stack|N Z|Sets the data bank register from the stack.|DBR <- pull|plb|Wrong DBR makes absolute addresses hit the wrong bank.
pld|Pull Direct Page|Stack|N Z|Restores the direct page register.|D <- pull16|pld|Keep D low byte 0 to avoid a penalty cycle.
plx|Pull X|Stack|N Z|Restores X.|X <- pull|plx|Width must match the phx that pushed it.
ply|Pull Y|Stack|N Z|Restores Y.|Y <- pull|ply|Width must match the push.
rep|Reset Processor Status Bits|System|N? V? M? X? D? I? Z? C?|Clears the status bits set in the mask. rep #$30 selects 16-bit A, X and Y.|P <- P & ~mask|rep #$30|Tell the assembler too (.a16/.i16 or .smart).
sep|Set Processor Status Bits|System|N? V? M? X? D? I? Z? C?|Sets the status bits in the mask. sep #$20 makes A 8-bit.|P <- P OR mask|sep #$20|Setting X clears the high bytes of X and Y.
rtl|Return from Subroutine Long|Branch||Returns from jsl.|PC, PBR <- pull|rtl|Only pairs with jsl.
stp|Stop the Processor|System||Halts until reset.|stop clock|stp|Only a reset wakes it.
stz|Store Zero|Load/Store||Writes zero to memory without using A.|M <- 0|stz $2100|Writes two bytes when M=0.
tcd|Transfer C to Direct Page|Load/Store|N Z|Copies the full 16-bit accumulator to D.|D <- C|tcd|16-bit regardless of M.
tcs|Transfer C to Stack Pointer|Load/Store||Sets the stack pointer from the accumulator.|S <- C|tcs|Sets no flags.
tdc|Transfer Direct Page to C|Load/Store|N Z|Copies D to the accumulator.|C <- D|tdc|16-bit regardless of M.
trb|Test and Reset Bits|Bitwise|Z|Clears in memory the bits set in A.|Z <- !(A & M); M <- M & ~A|trb $12|Z reflects the value before clearing.
tsb|Test and Set Bits|Bitwise|Z|Sets in memory the bits set in A.|Z <- !(A & M); M <- M OR A|tsb $12|Z reflects the value before setting.
tsc|Transfer Stack Pointer to C|Load/Store|N Z|Copies S to the accumulator.|C <- S|tsc|16-bit regardless of M.
txy|Transfer X to Y|Load/Store|N Z|Copies X into Y.|Y <- X|txy|Width follows X.
tyx|Transfer Y to X|Load/Store|N Z|Copies Y into X.|X <- Y|tyx|Width follows X.
wai|Wait for Interrupt|System||Sleeps until an interrupt arrives.|wait|wai|With I=1 it wakes but skips the handler.
wdm|Reserved (WDM)|System||A two-byte no-operation reserved for future use.|none|wdm #$00|Some emulators use it as a debug hook.
xba|Exchange B and A|Load/Store|N Z|Swaps the high and low bytes of the accumulator.|A <-> B|xba|Flags come from the new low byte.
xce|Exchange Carry and Emulation|System|C E M? X?|Swaps carry and the emulation flag. clc then xce enters native mode.|C <-> E|clc ; xce|The CPU boots in emulation mode.
`;

function build(): Map<string, Op> {
  const ops = new Map<string, Op>();
  const base = build6502();
  for (const [name, op] of base) {
    if (op.category === 'Undocumented') continue;
    // Re-map 6502 flags onto the 65816 layout.
    const spec = FLAGS6502.map((f, i) => (f === 'B' || op.forms[0].flags[i] === '-' ? '' : f + op.forms[0].flags[i])).join(' ').trim();
    ops.set(name, { ...op, forms: [], category: op.category, operation: op.operation, gotchas: op.gotchas, description: op.description, ...{ flagsSpec: spec } });
  }
  const specs = new Map<string, string>([...ops].map(([n, o]) => [n, (o as Op & { flagsSpec: string }).flagsSpec]));
  specs.set('brk', 'D0 I1');
  for (const [mnemonic, fullName, category, flags, description, operation, example, gotcha] of rows(EXTRA)) {
    ops.set(mnemonic, { mnemonic, fullName, category, description, operation, examples: example.split(' ; '), gotchas: [gotcha], forms: [] });
    specs.set(mnemonic, flags);
  }
  TABLE.forEach(([mnemonic, raw], code) => {
    const mode = raw === 'raw' ? RAW[mnemonic] : raw;
    const [name, operand, bytes, sample] = MODES[mode];
    const op = ops.get(mnemonic)!;
    const form: Form = {
      syntax: `${mnemonic} ${operand}`.trim(),
      mode: name,
      hex: hex2(code),
      bytes: mode === 'imm_m' ? '2 (3 if M=0)' : mode === 'imm_x' ? '2 (3 if X=0)' : String(bytes),
      cycles: cycles(mnemonic, mode),
      flags: flagString(FLAGS, mnemonic === 'bit' && mode === 'imm_m' ? 'Z' : specs.get(mnemonic)!),
      sample: `${mnemonic} ${sample}`.trim(),
    };
    op.forms.push(form);
  });
  // The A-register versions of inc and dec exist only here, not on the 6502.
  ops.get('inc')!.gotchas = ['inc a exists on the 65816 (also written ina).'];
  ops.get('dec')!.gotchas = ['dec a exists on the 65816 (also written dea).'];
  ops.get('sta')!.gotchas = ['Writes two bytes when M=0.'];
  for (const [alias, real] of [['ina', 'inc'], ['dea', 'dec'], ['blt', 'bcc'], ['bge', 'bcs'], ['swa', 'xba'], ['tas', 'tcs'], ['tsa', 'tsc'], ['tad', 'tcd'], ['tda', 'tdc']])
    ops.set(alias, ops.get(real)!);
  return ops;
}

export const set: CpuSet = { name: '65816', flagNames: FLAGS, ops: build(), common: ['lda', 'sta', 'stz', 'rep', 'sep', 'jsr', 'jsl', 'bne', 'wai', 'xce', 'ldx', 'cpx'] };
