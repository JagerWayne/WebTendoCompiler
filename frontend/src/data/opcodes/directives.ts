// Assembler directives per toolchain: ca65 (NES, SNES), RGBDS (GB, GBC), GNU as (GBA).
import { rows, type Op } from './types';

// name | full name | description | example
const CA65 = `
.segment|Segment|Puts the following bytes in a named segment, which the linker config places in memory.|.segment "CODE"
.byte|Bytes|Emits 8-bit values or strings.|.byte $3F, "NES"
.word|Words|Emits 16-bit values, low byte first.|.word nmi, reset, irq
.addr|Addresses|Emits 16-bit addresses.|.addr table
.res|Reserve|Reserves a number of bytes, optionally filled with a value.|.res 16, 0
.incbin|Include Binary|Inserts a binary file.|.incbin "chr.bin"
.include|Include Source|Inserts another source file.|.include "macros.inc"
.proc|Procedure|Opens a named scope for a routine; close with .endproc.|.proc reset
.endproc|End Procedure|Closes .proc.|.endproc
.macro|Macro|Defines a macro; close with .endmacro.|.macro wait
.endmacro|End Macro|Closes .macro.|.endmacro
.if|Conditional|Assembles the block only if the expression is true.|.if DEBUG
.endif|End Conditional|Closes .if.|.endif
.define|Define|Text replacement, like a C macro.|.define SPEED 2
.setcpu|Set CPU|Chooses the instruction set.|.setcpu "6502X"
.p816|65816 Mode|Enables 65816 instructions.|.p816
.smart|Smart Mode|Tracks REP and SEP to size immediates.|.smart
.a8|8-bit Accumulator|Tells the assembler A is 8-bit (M=1).|.a8
.a16|16-bit Accumulator|Tells the assembler A is 16-bit (M=0).|.a16
.i8|8-bit Index|Tells the assembler X and Y are 8-bit.|.i8
.i16|16-bit Index|Tells the assembler X and Y are 16-bit.|.i16
.export|Export|Makes a symbol visible to other files.|.export reset
.import|Import|Uses a symbol defined in another file.|.import main
`;

const RGBDS = `
section|Section|Starts a block of code or data and says where it goes: ROM0, ROMX, VRAM, WRAM0, HRAM.|SECTION "entry", ROM0[$100]
rom0|ROM Bank 0|The fixed first 16 KB of ROM, $0000-$3FFF.|SECTION "main", ROM0[$150]
romx|Switchable ROM Bank|The banked 16 KB at $4000-$7FFF.|SECTION "data", ROMX, BANK[2]
wram0|Work RAM|RAM at $C000.|SECTION "vars", WRAM0
hram|High RAM|Fast RAM at $FF80, reachable with ldh.|SECTION "hvars", HRAM
vram|Video RAM|Tile and map memory at $8000.|SECTION "tiles", VRAM
ds|Define Space|Reserves a number of bytes, optionally filled with a value. @ is the current address.|ds $150 - @, 0
db|Define Bytes|Emits 8-bit values or strings.|db $3C, "HI"
dw|Define Words|Emits 16-bit values, low byte first. A backtick literal writes one tile row.|dw \`00033000
dl|Define Longs|Emits 32-bit values.|dl $12345678
equ|Equate|Defines a constant.|DEF SPEED EQU 2
def|Define|Introduces a constant or variable.|DEF LCDC EQU $FF40
include|Include Source|Inserts another source file.|INCLUDE "hardware.inc"
incbin|Include Binary|Inserts a binary file.|INCBIN "tiles.2bpp"
macro|Macro|Defines a macro; close with ENDM.|MACRO wait
endm|End Macro|Closes MACRO.|ENDM
rept|Repeat|Repeats a block; close with ENDR.|REPT 8
endr|End Repeat|Closes REPT.|ENDR
if|Conditional|Assembles the block only if true.|IF DEF(DEBUG)
endc|End Conditional|Closes IF.|ENDC
export|Export|Makes a symbol visible to other files.|EXPORT Start
charmap|Character Map|Maps text characters to tile numbers.|CHARMAP "A", 1
`;

const GAS = `
.section|Section|Chooses the output section, with flags such as "ax" (allocatable, executable).|.section .crt0, "ax"
.text|Text Section|Switches to the code section.|.text
.data|Data Section|Switches to initialised data.|.data
.bss|BSS Section|Switches to zero-initialised data.|.bss
.global|Global Symbol|Exports a symbol to the linker.|.global _start
.arm|ARM State|Assembles the following code as 32-bit ARM.|.arm
.type|Symbol Type|Marks a symbol as a function or an object, so ARM and Thumb interworking links correctly.|.type main, %function
.thumb|Thumb State|Assembles the following code as 16-bit Thumb.|.thumb
.code|Code Width|.code 16 means Thumb, .code 32 means ARM.|.code 16
.thumb_func|Thumb Function|Marks the next label as a Thumb function, so bx gets the low bit set.|.thumb_func
.syntax|Syntax Flavour|Selects unified assembler syntax.|.syntax unified
.word|Word|Emits 32-bit values.|.word __data_start
.hword|Halfword|Emits 16-bit values.|.hword 0xEA00
.byte|Byte|Emits 8-bit values.|.byte 0x96, 0
.ascii|String|Emits text without a terminating zero.|.ascii "WEBTENDO"
.asciz|Zero-terminated String|Emits text followed by a zero byte.|.asciz "hi"
.space|Space|Reserves zero-filled bytes.|.space 156
.align|Align|Pads to a power-of-two boundary on ARM.|.align 2
.pool|Literal Pool|Places the constants used by ldr rd, =value here.|.pool
.ltorg|Literal Pool|Same as .pool.|.ltorg
.equ|Equate|Defines a constant.|.equ REG_KEYS, 0x04000130
.incbin|Include Binary|Inserts a binary file.|.incbin "rest.bin"
`;

function build(table: string, toolchain: string): Map<string, Op> {
  return new Map(rows(table).map(([name, fullName, description, example]) => [name, {
    mnemonic: name, fullName, category: `${toolchain} directive`, description, operation: '',
    examples: [example], gotchas: [], forms: [],
  }]));
}

export const DIRECTIVES = { ca65: build(CA65, 'ca65'), rgbds: build(RGBDS, 'RGBDS'), gas: build(GAS, 'GNU as') };
