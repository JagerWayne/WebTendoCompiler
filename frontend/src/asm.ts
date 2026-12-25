import { StreamLanguage } from '@codemirror/language';
import { cpp } from '@codemirror/lang-cpp';
import type { Extension } from '@codemirror/state';
import { PLATFORMS, type SyntaxMode, type System } from '../../shared/platforms';

const words = (s: string) => new Set(s.split(' '));
const M6502 = 'adc and asl bcc bcs beq bit bmi bne bpl brk bvc bvs clc cld cli clv cmp cpx cpy dec dex dey eor inc inx iny jmp jsr lda ldx ldy lsr nop ora pha php pla plp rol ror rti rts sbc sec sed sei sta stx sty tax tay tsx txa txs tya';
const M65816 = `${M6502} brl bra cop jml jsl mvn mvp pea pei per phb phd phk phx phy plb pld plx ply rep rtl sep stp stz tcd tcs tdc trb tsb tsc txy tyx wai wdm xba xce`;
const SM83 = 'adc add and bit call ccf cp cpl daa dec di ei halt inc jp jr ld ldh nop or pop push res ret reti rl rla rlc rlca rr rra rrc rrca rst sbc scf set sla sra srl stop sub swap xor';
const ARM = 'adc add adds and ands asr asrs b beq bne bgt blt bge ble bhi bls bcc bcs blo bic bl bx cmp cmn eor ldm ldmia ldr ldrb ldrh ldrsb ldrsh lsl lsls lsr lsrs mov movs mul muls mvn neg orr orrs pop push ror rsb sbc stm stmia str strb strh sub subs swi svc tst';
// MIPS III (VR4300). Pseudo-instructions such as li and move are left out on purpose.
const MIPS = 'add addi addiu addu and andi b beq beql bgez bgtz blez bltz bne break cache daddi daddiu daddu dadd ddiv ddivu dmult dmultu dsll dsll32 dsllv dsra dsra32 dsrav dsrl dsrl32 dsrlv dsub dsubu div divu eret j jal jalr jr lb lbu ld ldl ldr lh lhu ll lld lui lw lwl lwr lwu mfc0 mfhi mflo mthi mtc0 mtlo mult multu nop nor or ori sb sc scd sd sdl sdr sh sll sllv slt slti sltiu sltu sra srav srl srlv sub subu sw swl swr sync syscall teq xor xori';

const MNEMONICS: Record<SyntaxMode, Set<string>> = {
  '6502': words(M6502), '65816': words(M65816), sm83: words(SM83), arm: words(ARM),
  mips: words(MIPS),
};

/** Line comments: ';' for the ca65 and RGBDS families, '@' or '//' for ARM, '#' for MIPS GNU as. */
const COMMENT: Record<SyntaxMode, RegExp> = {
  '6502': /^;.*/, '65816': /^;.*/, sm83: /^;.*/,
  arm: /^(@.*|\/\/.*|\/\*.*?\*\/)/, mips: /^#.*/,
};

const assembly = (mode: SyntaxMode) =>
  StreamLanguage.define({
    name: 'asm',
    token(s) {
      if (s.eatSpace()) return null;
      if (s.match(COMMENT[mode])) return 'comment';
      if (s.match(/^"([^"\\]|\\.)*"/)) return 'string';
      if (s.match(/^(#?\$[0-9a-f]+|#?0x[0-9a-f]+|%[01]+|`[0-3]+|#?\d+)/i)) return 'number';
      if (s.match(/^@?[\w.]*:/)) return 'labelName';
      if (s.match(/^\.\w+/)) return 'meta';
      const word = s.match(/^\w+/) as RegExpMatchArray | null;
      if (word) {
        const w = word[0].toLowerCase();
        if (MNEMONICS[mode].has(w)) return 'keyword';
        return /^(section|db|dw|ds|include|incbin|def|equ|range|global)$/.test(w) ? 'meta' : 'variableName';
      }
      s.next();
      return null;
    },
  });

export function languageFor(file: string, system: System): Extension {
  if (/\.(c|h|cc|cpp|hpp)$/i.test(file)) return cpp();
  if (/\.(s|asm|inc)$/i.test(file)) return assembly(PLATFORMS[system].syntaxMode);
  return [];
}
