// Virtual Boy CPU (NEC V810 with Nintendo's additions). GNU as operand order: source first, destination last.
// Bit-string instructions are not listed.
import { buildRisc } from './risc';

const TABLE = `
mov|Move|Data||Copies a register or a signed 5-bit immediate. Flags are unchanged.|reg2 <- reg1 or imm5|mov r6, r7|reg1/imm5, reg2|The destination is on the right.
movea|Move Effective Address|Data||Adds a sign-extended 16-bit immediate to a register without touching flags.|reg2 <- reg1 + sext(imm16)|movea 0x1234, r0, r7|imm16, reg1, reg2|The immediate is sign-extended, so pair it with a corrected movhi.
movhi|Move High Halfword|Data||Adds a 16-bit immediate shifted left 16 bits.|reg2 <- reg1 + (imm16 << 16)|movhi 0x0500, r0, r7|imm16, reg1, reg2|Flags are unchanged.
add|Add|Arithmetic|all|Adds a register or a signed 5-bit immediate.|reg2 <- reg2 + reg1 or imm5|add r6, r7|reg1/imm5, reg2|The immediate form only reaches -16 to 15.
addi|Add Immediate|Arithmetic|all|Adds a signed 16-bit immediate.|reg2 <- reg1 + sext(imm16)|addi 100, r6, r7|imm16, reg1, reg2|
sub|Subtract|Arithmetic|all|Subtracts reg1 from reg2.|reg2 <- reg2 - reg1|sub r6, r7|reg1, reg2|The order is reg2 minus reg1.
cmp|Compare|Compare|all|Sets flags from reg2 minus reg1 or imm5 and discards the result.|flags(reg2 - reg1)|cmp r6, r7|reg1/imm5, reg2|A following bgt tests reg2 > reg1.
mul|Multiply|Arithmetic|Z S V|Signed multiply.|r30:reg2 <- reg2 * reg1|mul r6, r7|reg1, reg2|r30 is overwritten with the high word.
mulu|Multiply Unsigned|Arithmetic|Z S V|Unsigned multiply.|r30:reg2 <- reg2 * reg1|mulu r6, r7|reg1, reg2|r30 is overwritten with the high word.
div|Divide|Arithmetic|Z S V|Signed divide.|reg2 <- reg2 / reg1; r30 <- remainder|div r6, r7|reg1, reg2|Dividing by zero raises an exception.
divu|Divide Unsigned|Arithmetic|Z S V0|Unsigned divide.|reg2 <- reg2 / reg1; r30 <- remainder|divu r6, r7|reg1, reg2|r30 is overwritten with the remainder.
and|AND|Bitwise|Z S V0|Bitwise AND.|reg2 <- reg2 & reg1|and r6, r7|reg1, reg2|
andi|AND Immediate|Bitwise|Z S0 V0|AND with a zero-extended 16-bit immediate.|reg2 <- reg1 & imm16|andi 0xFF, r6, r7|imm16, reg1, reg2|The upper 16 bits of the result are always zero.
or|OR|Bitwise|Z S V0|Bitwise OR.|reg2 <- reg2 OR reg1|or r6, r7|reg1, reg2|
ori|OR Immediate|Bitwise|Z S V0|OR with a zero-extended 16-bit immediate.|reg2 <- reg1 OR imm16|ori 0x5678, r7, r7|imm16, reg1, reg2|
xor|XOR|Bitwise|Z S V0|Bitwise exclusive OR.|reg2 <- reg2 ^ reg1|xor r6, r7|reg1, reg2|
xori|XOR Immediate|Bitwise|Z S V0|XOR with a zero-extended 16-bit immediate.|reg2 <- reg1 ^ imm16|xori 0xFF, r6, r7|imm16, reg1, reg2|
not|NOT|Bitwise|Z S V0|Copies the complement of reg1.|reg2 <- ~reg1|not r6, r7|reg1, reg2|
shl|Shift Left|Shift|Z S V0 C|Shifts left by a register or imm5.|reg2 <- reg2 << n|shl 2, r7|reg1/imm5, reg2|Only the low 5 bits of the count are used.
shr|Shift Right Logical|Shift|Z S V0 C|Shifts right, filling with zeros.|reg2 <- reg2 >>> n|shr 2, r7|reg1/imm5, reg2|
sar|Shift Right Arithmetic|Shift|Z S V0 C|Shifts right, keeping the sign.|reg2 <- reg2 >> n|sar 2, r7|reg1/imm5, reg2|
ld.b|Load Byte|Load/Store||Loads a sign-extended byte.|reg2 <- sext(mem8[reg1 + disp16])|ld.b 0[r6], r7|disp16[reg1], reg2|Use andi to treat the byte as unsigned.
ld.h|Load Halfword|Load/Store||Loads a sign-extended 16-bit value.|reg2 <- sext(mem16[reg1 + disp16])|ld.h 0[r6], r7|disp16[reg1], reg2|The low address bit is ignored.
ld.w|Load Word|Load/Store||Loads 32 bits.|reg2 <- mem32[reg1 + disp16]|ld.w 4[r3], r7|disp16[reg1], reg2|The low two address bits are ignored.
st.b|Store Byte|Load/Store||Stores the low 8 bits.|mem8[reg1 + disp16] <- reg2|st.b r7, 0[r6]|reg2, disp16[reg1]|
st.h|Store Halfword|Load/Store||Stores the low 16 bits.|mem16[reg1 + disp16] <- reg2|st.h r7, 0[r6]|reg2, disp16[reg1]|VIP memory is usually written 16 or 32 bits at a time.
st.w|Store Word|Load/Store||Stores 32 bits.|mem32[reg1 + disp16] <- reg2|st.w r7, 4[r3]|reg2, disp16[reg1]|
in.b|Input Byte|I/O||Reads a byte from I/O space, zero-extended.|reg2 <- zext(port8[reg1 + disp16])|in.b 0[r6], r7|disp16[reg1], reg2|Zero-extends, unlike ld.b.
in.h|Input Halfword|I/O||Reads 16 bits, zero-extended.|reg2 <- zext(port16[reg1 + disp16])|in.h 0[r6], r7|disp16[reg1], reg2|
in.w|Input Word|I/O||Reads 32 bits from I/O space.|reg2 <- port32[reg1 + disp16]|in.w 0[r6], r7|disp16[reg1], reg2|
out.b|Output Byte|I/O||Writes a byte to I/O space.|port8[reg1 + disp16] <- reg2|out.b r7, 0[r6]|reg2, disp16[reg1]|
out.h|Output Halfword|I/O||Writes 16 bits to I/O space.|port16[reg1 + disp16] <- reg2|out.h r7, 0[r6]|reg2, disp16[reg1]|
out.w|Output Word|I/O||Writes 32 bits to I/O space.|port32[reg1 + disp16] <- reg2|out.w r7, 0[r6]|reg2, disp16[reg1]|
jmp|Jump Register|Branch||Jumps to the address in a register.|PC <- reg1|jmp [r31]|[reg1]|jmp [r31] is the function return.
jr|Jump Relative|Branch||Unconditional jump with a 26-bit displacement.|PC <- PC + disp26|jr label|target|
jal|Jump and Link|Call||Calls a function, saving the return address in r31.|r31 <- PC + 4; PC <- PC + disp26|jal func|target|Save r31 first if the callee calls again.
br|Branch Always|Branch||Short unconditional branch.|PC <- PC + disp9|br label|target|Reach is -256 to 254 bytes.
be|Branch if Equal|Branch||Branches if Z is set.|if Z then PC <- target|be label|target|
bne|Branch if Not Equal|Branch||Branches if Z is clear.|if !Z then PC <- target|bne label|target|
bgt|Branch if Greater (signed)|Branch||Signed greater than.|if !((S ^ OV) OR Z) then PC <- target|bgt label|target|
bge|Branch if Greater or Equal (signed)|Branch||Signed greater or equal.|if !(S ^ OV) then PC <- target|bge label|target|
blt|Branch if Less (signed)|Branch||Signed less than.|if S ^ OV then PC <- target|blt label|target|
ble|Branch if Less or Equal (signed)|Branch||Signed less or equal.|if (S ^ OV) OR Z then PC <- target|ble label|target|
bh|Branch if Higher (unsigned)|Branch||Unsigned greater than.|if !(CY OR Z) then PC <- target|bh label|target|
bnh|Branch if Not Higher (unsigned)|Branch||Unsigned less or equal.|if CY OR Z then PC <- target|bnh label|target|
bl|Branch if Lower (unsigned)|Branch||Branches if carry is set.|if CY then PC <- target|bl label|target|Not a call: use jal to call.
bnl|Branch if Not Lower (unsigned)|Branch||Branches if carry is clear.|if !CY then PC <- target|bnl label|target|
bn|Branch if Negative|Branch||Branches if S is set.|if S then PC <- target|bn label|target|
bp|Branch if Positive|Branch||Branches if S is clear.|if !S then PC <- target|bp label|target|
bv|Branch if Overflow|Branch||Branches if OV is set.|if OV then PC <- target|bv label|target|
bnv|Branch if No Overflow|Branch||Branches if OV is clear.|if !OV then PC <- target|bnv label|target|
setf|Set Flag Condition|Compare||Writes 1 or 0 depending on a condition number.|reg2 <- condition ? 1 : 0|setf 2, r7|cond, reg2|Condition 2 is equal.
ldsr|Load System Register|System||Writes a system register.|sr[id] <- reg2|ldsr r6, 5|reg2, regID|Register 5 is PSW.
stsr|Store System Register|System||Reads a system register.|reg2 <- sr[id]|stsr 5, r6|regID, reg2|
cli|Clear Interrupt Disable|System||Enables interrupts.|PSW.ID <- 0|cli||
sei|Set Interrupt Disable|System||Disables interrupts.|PSW.ID <- 1|sei||
trap|Software Trap|System||Raises a software exception.|exception vector|trap 0|vector|
reti|Return from Exception|System|all|Returns from an interrupt or exception.|PC, PSW <- saved values|reti||Use this, not jmp [r31], in handlers.
halt|Halt|System||Stops the CPU until an interrupt.|wait for interrupt|halt||Interrupts must be able to fire or it never wakes.
addf.s|Add Float|Float|all|Single-precision add on general registers.|reg2 <- reg2 + reg1|addf.s r6, r7|reg1, reg2|There is no separate float register file.
subf.s|Subtract Float|Float|all|Single-precision subtract.|reg2 <- reg2 - reg1|subf.s r6, r7|reg1, reg2|
mulf.s|Multiply Float|Float|all|Single-precision multiply.|reg2 <- reg2 * reg1|mulf.s r6, r7|reg1, reg2|
divf.s|Divide Float|Float|all|Single-precision divide.|reg2 <- reg2 / reg1|divf.s r6, r7|reg1, reg2|
cmpf.s|Compare Float|Float|all|Compares two floats.|flags(reg2 - reg1)|cmpf.s r6, r7|reg1, reg2|
cvt.ws|Convert Word to Float|Float|all|Integer to float.|reg2 <- float(reg1)|cvt.ws r6, r7|reg1, reg2|
cvt.sw|Convert Float to Word|Float|Z S V0|Float to integer with rounding.|reg2 <- round(reg1)|cvt.sw r6, r7|reg1, reg2|
trnc.sw|Truncate Float to Word|Float|Z S V0|Float to integer toward zero.|reg2 <- trunc(reg1)|trnc.sw r6, r7|reg1, reg2|
mpyhw|Multiply Halfword|Nintendo||Multiplies reg2 by the low 17 bits of reg1.|reg2 <- reg2 * sext17(reg1)|mpyhw r6, r7|reg1, reg2|Virtual Boy only.
rev|Reverse Bits|Nintendo||Reverses the bit order of reg1.|reg2 <- reverse(reg1)|rev r6, r7|reg1, reg2|Virtual Boy only.
xb|Exchange Bytes|Nintendo||Swaps the two low bytes.|reg2[15:0] <- byteswap(reg2[15:0])|xb r7|reg2|Virtual Boy only.
xh|Exchange Halfwords|Nintendo||Swaps the two halves.|reg2 <- rotate(reg2, 16)|xh r7|reg2|Virtual Boy only.
nop|No Operation|Special||Assembles to a branch that is never taken.|none|nop||
`;

export const set = buildRisc(TABLE, ['Z', 'S', 'V', 'C'], 'V810', ['mov', 'movea', 'movhi', 'add', 'cmp', 'ld.w', 'st.h', 'jal', 'jmp', 'be', 'bne'], { bz: 'be', bnz: 'bne', bc: 'bl', bnc: 'bnl' });
