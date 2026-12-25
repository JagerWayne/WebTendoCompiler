import { StreamLanguage } from '@codemirror/language';
import { cpp } from '@codemirror/lang-cpp';
import type { Extension } from '@codemirror/state';
import type { System } from './api';

const words = (s: string) => new Set(s.split(' '));
const M6502 = 'adc and asl bcc bcs beq bit bmi bne bpl brk bvc bvs clc cld cli clv cmp cpx cpy dec dex dey eor inc inx iny jmp jsr lda ldx ldy lsr nop ora pha php pla plp rol ror rti rts sbc sec sed sei sta stx sty tax tay tsx txa txs tya';
const M65816 = `${M6502} brl bra cop jml jsl mvn mvp pea pei per phb phd phk phx phy plb pld plx ply rep rtl sep stp stz tcd tcs tdc trb tsb tsc txy tyx wai wdm xba xce`;
const SM83 = 'adc add and bit call ccf cp cpl daa dec di ei halt inc jp jr ld ldh nop or pop push res ret reti rl rla rlc rlca rr rra rrc rrca rst sbc scf set sla sra srl stop sub swap xor';
const ARM = 'adc add adds and ands asr asrs b beq bne bgt blt bge ble bhi bls bcc bcs blo bic bl bxcmp cmn eor ldm ldmia ldr ldrb ldrh ldrsb ldrsh lsl lsls lsr lsrs mov movs mul muls mvn neg orr orrs pop push ror rsb sbc stm stmia str strb strh sub subs swi svc tst';

const MNEMONICS: Record<System, Set<string>> = {
  nes: words(M6502), snes: words(M65816), gb: words(SM83), gbc: words(SM83), gba: words(ARM),
};

const assembly = (system: System) =>
  StreamLanguage.define({
    name: 'asm',
    token(s) {
      if (s.eatSpace()) return null;
      if (s.match(system === 'gba' ? /^(@.*|\/\/.*|\/\*.*?\*\/)/ : /^;.*/)) return 'comment';
      if (s.match(/^"([^"\\]|\\.)*"/)) return 'string';
      if (s.match(/^(#?\$[0-9a-f]+|#?0x[0-9a-f]+|%[01]+|`[0-3]+|#?\d+)/i)) return 'number';
      if (s.match(/^@?[\w.]*:/)) return 'labelName';
      if (s.match(/^\.\w+/)) return 'meta';
      const word = s.match(/^\w+/) as RegExpMatchArray | null;
      if (word) {
        const w = word[0].toLowerCase();
        if (MNEMONICS[system].has(w)) return 'keyword';
        return /^(section|db|dw|ds|include|incbin|def|equ|range|global)$/.test(w) ? 'meta' : 'variableName';
      }
      s.next();
      return null;
    },
  });

export function languageFor(file: string, system: System): Extension {
  if (/\.(c|h)$/i.test(file)) return cpp();
  if (/\.(s|asm|inc)$/i.test(file)) return assembly(system);
  return [];
}
