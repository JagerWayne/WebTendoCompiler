// Switch CPU (ARM Cortex-A57, AArch64, A64 instruction set). Flags are NZCV.
import { buildRisc } from './risc';

const TABLE = `
mov|Move|Data movement||Copies a register or an immediate. The assembler picks orr, movz or movn for you.|Xd <- Op2|mov x0, x1|Xd, Op2|mov to or from sp is an alias of add.
movz|Move Wide with Zero|Data movement||Writes a 16-bit immediate, optionally shifted by 0, 16, 32 or 48 bits, and zeroes the rest.|Xd <- imm16 << shift|movz x0, #0x1234, lsl #16|Xd, #imm16{, lsl #n}|Follow with movk for larger constants.
movk|Move Wide with Keep|Data movement||Writes a 16-bit immediate into one field and keeps the other bits.|Xd[field] <- imm16|movk x0, #0x5678|Xd, #imm16{, lsl #n}|
movn|Move Wide with NOT|Data movement||Writes the inverse of a shifted 16-bit immediate.|Xd <- NOT(imm16 << shift)|movn x0, #0|Xd, #imm16{, lsl #n}|movn x0, #0 loads -1.
add|Add|Arithmetic||Adds two values.|Xd <- Xn + Op2|add x0, x1, x2|Xd, Xn, Op2|
adds|Add and Set Flags|Arithmetic|N Z C V|Adds and sets NZCV.|Xd <- Xn + Op2; NZCV <- flags|adds x0, x1, #1|Xd, Xn, Op2|cmn is adds with the zero register as destination.
sub|Subtract|Arithmetic||Subtracts Op2 from Xn.|Xd <- Xn - Op2|sub x0, x1, #16|Xd, Xn, Op2|
subs|Subtract and Set Flags|Arithmetic|N Z C V|Subtracts and sets NZCV.|Xd <- Xn - Op2; NZCV <- flags|subs x0, x0, #1|Xd, Xn, Op2|C is set when there is no borrow.
cmp|Compare|Compare|N Z C V|Subtracts and keeps only the flags.|NZCV <- Xn - Op2|cmp x0, #0|Xn, Op2|An alias of subs with the zero register as destination.
cmn|Compare Negative|Compare|N Z C V|Adds and keeps only the flags.|NZCV <- Xn + Op2|cmn x0, #1|Xn, Op2|
and|AND|Bitwise||Xd <- Xn AND Op2.|Xd <- Xn & Op2|and x0, x1, #0xff|Xd, Xn, Op2|Immediates must be encodable bitmask values.
ands|AND and Set Flags|Bitwise|N Z C V|ANDs and sets N and Z; C and V are cleared.|Xd <- Xn & Op2; NZCV <- flags|ands x0, x1, #1|Xd, Xn, Op2|tst is ands with the zero register as destination.
orr|OR|Bitwise||Xd <- Xn OR Op2.|Xd <- Xn OR Op2|orr x0, x1, x2|Xd, Xn, Op2|orr with xzr as Xn is the register copy used by mov.
eor|Exclusive OR|Bitwise||Xd <- Xn XOR Op2.|Xd <- Xn ^ Op2|eor x0, x1, x2|Xd, Xn, Op2|
lsl|Logical Shift Left|Shift||Xd <- Xn << amount.|Xd <- Xn << #amount|lsl x0, x1, #4|Xd, Xn, #amount|An alias of ubfm; lslv takes the amount from a register.
lsr|Logical Shift Right|Shift||Xd <- Xn >> amount, zero fill.|Xd <- Xn >> #amount|lsr x0, x1, #8|Xd, Xn, #amount|
asr|Arithmetic Shift Right|Shift||Xd <- Xn >> amount, sign fill.|Xd <- Xn >>a #amount|asr x0, x1, #2|Xd, Xn, #amount|Rounds toward minus infinity, unlike division.
mul|Multiply|Arithmetic||Xd <- low 64 bits of Xn * Xm. An alias of madd with the zero register as addend.|Xd <- Xn * Xm|mul x0, x1, x2|Xd, Xn, Xm|
madd|Multiply-Add|Arithmetic||Xd <- Xa + Xn * Xm.|Xd <- Xa + Xn * Xm|madd x0, x1, x2, x3|Xd, Xn, Xm, Xa|
udiv|Unsigned Divide|Arithmetic||Xd <- Xn / Xm, unsigned.|Xd <- Xn / Xm|udiv x0, x1, x2|Xd, Xn, Xm|Dividing by zero gives 0; it does not trap.
sdiv|Signed Divide|Arithmetic||Xd <- Xn / Xm, signed.|Xd <- Xn / Xm|sdiv x0, x1, x2|Xd, Xn, Xm|Dividing by zero gives 0; it does not trap.
ldr|Load Register|Load/Store||Loads a 64-bit (Xt) or 32-bit (Wt) register.|Xt <- mem64[Xn + offset]|ldr x0, [x1, #8]|Xt, [Xn, #imm]|The unsigned offset must be a multiple of the access size.
str|Store Register|Load/Store||Stores a 64-bit (Xt) or 32-bit (Wt) register.|mem64[Xn + offset] <- Xt|str x0, [sp, #16]|Xt, [Xn, #imm]|
ldrb|Load Register Byte|Load/Store||Loads one byte, zero-extended into Wt.|Wt <- zero_extend(mem8[Xn])|ldrb w0, [x1]|Wt, [Xn]|
strb|Store Register Byte|Load/Store||Stores the low 8 bits of Wt.|mem8[Xn] <- Wt[7:0]|strb w0, [x1]|Wt, [Xn]|
ldp|Load Pair of Registers|Load/Store||Loads two registers from consecutive memory.|Xt1, Xt2 <- mem128[...]|ldp x29, x30, [sp], #16|Xt1, Xt2, [Xn], #imm|Common in function epilogues.
stp|Store Pair of Registers|Load/Store||Stores two registers to consecutive memory.|mem128[...] <- Xt1, Xt2|stp x29, x30, [sp, #-16]!|Xt1, Xt2, [Xn, #imm]!|The ! writes the new address back to sp.
adr|Form PC-relative Address|Address||Xd <- PC + offset, within about 1 MB.|Xd <- PC + offset|adr x0, table|Xd, label|Use adrp with add for addresses further away.
adrp|Form PC-relative Page Address|Address||Xd <- address of the 4 KB page holding label.|Xd <- page(PC + offset)|adrp x0, table|Xd, label|Follow with add using :lo12: to reach the exact address.
b|Branch|Branch||Branches to a label.|PC <- target|b loop|label|
b.cond|Conditional Branch|Branch||Branches if the flags meet the condition, such as b.eq or b.lt.|if cond then PC <- target|b.eq done|label|The flags come from the most recent flag-setting instruction.
bl|Branch with Link|Call||Calls a subroutine; the return address goes to X30.|X30 <- PC + 4; PC <- target|bl memcpy|label|
br|Branch to Register|Branch||Jumps to the address in Xn.|PC <- Xn|br x16|Xn|
blr|Branch with Link to Register|Call||Calls the address in Xn; the return address goes to X30.|X30 <- PC + 4; PC <- Xn|blr x16|Xn|
ret|Return|Branch||Returns to the address in Xn, default X30.|PC <- Xn|ret|{Xn}|
cbz|Compare and Branch on Zero|Branch||Branches if Xt is zero.|if Xt == 0 then PC <- target|cbz x0, done|Xt, label|Reaches about 1 MB.
cbnz|Compare and Branch on Nonzero|Branch||Branches if Xt is not zero.|if Xt != 0 then PC <- target|cbnz x0, loop|Xt, label|
tbz|Test Bit and Branch if Zero|Branch||Branches if one bit of Xt is zero.|if Xt[bit] == 0 then PC <- target|tbz x0, #3, skip|Xt, #bit, label|Reaches about 32 KB.
csel|Conditional Select|Data movement||Xd <- Xn if cond holds, otherwise Xm.|Xd <- cond ? Xn : Xm|csel x0, x1, x2, eq|Xd, Xn, Xm, cond|
cset|Conditional Set|Data movement||Wd <- 1 if cond holds, otherwise 0. An alias of csinc.|Wd <- cond ? 1 : 0|cset w0, eq|Wd, cond|
svc|Supervisor Call|System||Calls into the operating system; the immediate selects the service.|supervisor call #imm|svc #0x1|#imm|On Switch this is how homebrew reaches the Horizon kernel.
nop|No Operation|System||Does nothing.|none|nop||
mrs|Move System Register to General Register|System||Reads a system register. Reading tpidr_el0 gives the thread pointer.|Xt <- system register|mrs x0, tpidr_el0|Xt, sysreg|Only allowed at a privilege level that can read the register.
`;

export const set = buildRisc(TABLE, ['N', 'Z', 'C', 'V'], 'AArch64', ['mov', 'ldr', 'str', 'add', 'sub', 'cmp', 'b', 'bl', 'ret', 'stp', 'ldp', 'adrp']);
