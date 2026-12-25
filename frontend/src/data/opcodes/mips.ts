// N64 CPU (NEC VR4300, MIPS III). Covers the integer instructions game code uses; no floating point or TLB.
import { buildRisc } from './risc';

const TABLE = `
lb|Load Byte|Load/Store||Loads one byte and sign-extends it.|rt <- sign_extend(mem8[rs + imm])|lb $t0, 0($a0)|rt, offset(base)|lbu zero-extends instead.
lbu|Load Byte Unsigned|Load/Store||Loads one byte and zero-extends it.|rt <- zero_extend(mem8[rs + imm])|lbu $t0, 0($a0)|rt, offset(base)|Use lb for signed data.
lh|Load Halfword|Load/Store||Loads 16 bits and sign-extends them.|rt <- sign_extend(mem16[rs + imm])|lh $t0, 2($a0)|rt, offset(base)|The address must be 2-byte aligned.
lhu|Load Halfword Unsigned|Load/Store||Loads 16 bits and zero-extends them.|rt <- zero_extend(mem16[rs + imm])|lhu $t0, 2($a0)|rt, offset(base)|The address must be 2-byte aligned.
lw|Load Word|Load/Store||Loads a 32-bit word; the result is sign-extended to 64 bits.|rt <- sign_extend(mem32[rs + imm])|lw $t0, 16($sp)|rt, offset(base)|The address must be 4-byte aligned, or an address error exception is raised.
lwu|Load Word Unsigned|Load/Store||Loads a 32-bit word and zero-extends it.|rt <- zero_extend(mem32[rs + imm])|lwu $t0, 0($a0)|rt, offset(base)|Use lw unless you need zero extension.
ld|Load Doubleword|Load/Store||Loads 64 bits.|rt <- mem64[rs + imm]|ld $t0, 8($sp)|rt, offset(base)|The address must be 8-byte aligned.
sb|Store Byte|Load/Store||Stores the low 8 bits of rt.|mem8[rs + imm] <- rt[7:0]|sb $t0, 0($a0)|rt, offset(base)|Only one byte is written; neighbours are untouched.
sh|Store Halfword|Load/Store||Stores the low 16 bits of rt.|mem16[rs + imm] <- rt[15:0]|sh $t0, 2($a0)|rt, offset(base)|The address must be 2-byte aligned.
sw|Store Word|Load/Store||Stores the low 32 bits of rt.|mem32[rs + imm] <- rt[31:0]|sw $t0, 0($a0)|rt, offset(base)|The address must be 4-byte aligned.
sd|Store Doubleword|Load/Store||Stores 64 bits.|mem64[rs + imm] <- rt|sd $ra, 0($sp)|rt, offset(base)|The address must be 8-byte aligned.
lui|Load Upper Immediate|Load/Store||Puts a 16-bit immediate in the upper half of rt.|rt <- sign_extend(imm << 16)|lui $t0, 0x8000|rt, imm|Combine with ori or addiu to build a 32-bit constant.
addi|Add Immediate|Arithmetic||Adds a sign-extended immediate and traps on signed overflow.|rt <- rs + sign_extend(imm)|addi $t0, $t0, 1|rt, rs, imm|Most code wants addiu, which never traps.
addiu|Add Immediate Unsigned|Arithmetic||Adds a sign-extended immediate and never traps on overflow.|rt <- rs + sign_extend(imm)|addiu $sp, $sp, -32|rt, rs, imm|The u means no overflow trap, not unsigned arithmetic.
daddiu|Doubleword Add Immediate Unsigned|Arithmetic||64-bit addiu.|rt <- rs + sign_extend(imm)|daddiu $sp, $sp, -16|rt, rs, imm|Never traps.
addu|Add Unsigned|Arithmetic||Adds two registers; no overflow trap. The 32-bit result is sign-extended.|rd <- rs + rt|addu $v0, $a0, $a1|rd, rs, rt|There is no subi: use addiu with a negative value.
subu|Subtract Unsigned|Arithmetic||Subtracts rt from rs; no overflow trap.|rd <- rs - rt|subu $t0, $t1, $t2|rd, rs, rt|Same no-trap rule as addu.
daddu|Doubleword Add Unsigned|Arithmetic||64-bit addu.|rd <- rs + rt|daddu $t0, $t1, $t2|rd, rs, rt|Never traps.
and|AND|Bitwise||Bitwise AND of two registers.|rd <- rs AND rt|and $t0, $t1, $t2|rd, rs, rt|Bitwise only; there is no carry.
andi|AND Immediate|Bitwise||ANDs a register with a zero-extended immediate.|rt <- rs AND zero_extend(imm)|andi $t0, $t0, 0xff|rt, rs, imm|The immediate is zero-extended, unlike addiu.
or|OR|Bitwise||Bitwise OR of two registers.|rd <- rs OR rt|or $t0, $t1, $zero|rd, rs, rt|OR with $zero is the usual register copy.
ori|OR Immediate|Bitwise||ORs a register with a zero-extended immediate.|rt <- rs OR zero_extend(imm)|ori $t0, $zero, 0x1234|rt, rs, imm|Zero-extended: ori cannot load a negative 32-bit value from a negative immediate.
xor|Exclusive OR|Bitwise||Bitwise XOR of two registers.|rd <- rs XOR rt|xor $t0, $t1, $t2|rd, rs, rt|Bits that differ become 1; equal bits become 0.
xori|Exclusive OR Immediate|Bitwise||XORs a register with a zero-extended immediate.|rt <- rs XOR zero_extend(imm)|xori $t0, $t0, 1|rt, rs, imm|Zero-extended, like ori.
nor|NOR|Bitwise||Bitwise NOR of two registers.|rd <- NOT (rs OR rt)|nor $t0, $t1, $zero|rd, rs, rt|NOR with $zero is bitwise NOT.
sll|Shift Left Logical|Shift||Shifts rt left by a constant; the 32-bit result is sign-extended.|rd <- rt << sa|sll $t0, $t1, 2|rd, rt, sa|sll $zero, $zero, 0 is the canonical nop.
srl|Shift Right Logical|Shift||Shifts rt right by a constant, filling with zeros.|rd <- rt >> sa|srl $t0, $t1, 8|rd, rt, sa|Use sra for signed values.
sra|Shift Right Arithmetic|Shift||Shifts rt right by a constant, keeping the sign.|rd <- rt >>a sa|sra $t0, $t1, 1|rd, rt, sa|Rounds toward minus infinity, unlike division.
sllv|Shift Left Logical Variable|Shift||Shifts rt left by the amount in rs.|rd <- rt << (rs AND 31)|sllv $t0, $t1, $t2|rd, rt, rs|Only the low five bits of rs are used.
dsll|Doubleword Shift Left Logical|Shift||Shifts a 64-bit register left by a constant.|rd <- rt << sa|dsll $t0, $t1, 3|rd, rt, sa|Shift amounts above 31 need dsll32.
slt|Set on Less Than|Compare||Sets rd to 1 if rs is less than rt, comparing signed values.|rd <- (rs < rt) signed|slt $t0, $t1, $t2|rd, rs, rt|sltu compares unsigned.
slti|Set on Less Than Immediate|Compare||Sets rt to 1 if rs is less than the signed immediate.|rt <- (rs < imm) signed|slti $t0, $t1, 10|rt, rs, imm|The immediate is sign-extended.
sltu|Set on Less Than Unsigned|Compare||Sets rd to 1 if rs is less than rt, comparing unsigned.|rd <- (rs < rt) unsigned|sltu $t0, $t1, $t2|rd, rs, rt|Compare with slt for signed values.
beq|Branch on Equal|Branch||Branches if rs equals rt.|if rs == rt then PC <- target|beq $t0, $t1, loop|rs, rt, label|The instruction in the delay slot always runs, taken or not.
bne|Branch on Not Equal|Branch||Branches if rs differs from rt.|if rs != rt then PC <- target|bne $t0, $zero, loop|rs, rt, label|The delay slot always runs.
beql|Branch on Equal Likely|Branch||Like beq, but the delay slot runs only when the branch is taken.|if rs == rt then PC <- target, else delay slot skipped|beql $t0, $t1, skip|rs, rt, label|Branch-likely forms were removed in later MIPS releases; avoid them in new code.
bgtz|Branch on Greater Than Zero|Branch||Branches if rs is greater than zero (signed).|if rs > 0 then PC <- target|bgtz $t0, loop|rs, label|The delay slot always runs.
j|Jump|Branch||Jumps within the current 256 MB region.|PC <- (PC AND 0xF0000000) OR (target << 2)|j main|target|The delay slot runs before the jump.
jal|Jump and Link|Call||Calls a subroutine; the return address goes to $ra.|$ra <- PC + 8; PC <- target|jal main|target|The delay slot runs before the call.
jr|Jump Register|Branch||Jumps to the address in a register.|PC <- rs|jr $ra|rs|The delay slot after jr $ra runs before the return.
jalr|Jump and Link Register|Call||Calls the address in a register.|rd <- PC + 8; PC <- rs|jalr $t9|rd, rs|The delay slot runs before the call.
mult|Multiply|Arithmetic||Multiplies two signed 32-bit values into HI and LO.|{HI, LO} <- rs * rt|mult $t0, $t1|rs, rt|Read the result with mfhi and mflo; multu is the unsigned form.
dmult|Doubleword Multiply|Arithmetic||Multiplies two signed 64-bit values into HI and LO.|{HI, LO} <- rs * rt|dmult $t0, $t1|rs, rt|Results stay in HI and LO until the next multiply or divide.
div|Divide|Arithmetic||Signed divide: quotient to LO, remainder to HI.|LO <- rs / rt; HI <- rs mod rt|div $t0, $t1|rs, rt|Division by zero does not trap; the result is undefined, so check first.
mflo|Move From LO|Arithmetic||Copies LO into a register.|rd <- LO|mflo $t0|rd|Read it before the next multiply or divide overwrites it.
mfhi|Move From HI|Arithmetic||Copies HI into a register.|rd <- HI|mfhi $t0|rd|After div, HI holds the remainder.
syscall|System Call|System||Raises the system call exception.|exception Sys|syscall|code|The exception handler decides what happens next.
break|Breakpoint|System||Raises the breakpoint exception.|exception Bp|break|code|Use only while debugging.
nop|No Operation|System||Does nothing. It assembles to sll $zero, $zero, 0.|none|nop||Often used to fill a delay slot.
mfc0|Move From Coprocessor 0|System||Reads a system control register.|rt <- CP0[rd]|mfc0 $t0, $12|rt, rd|Coprocessor 0 belongs to the operating system; game code rarely uses it.
mtc0|Move To Coprocessor 0|System||Writes a system control register.|CP0[rd] <- rt|mtc0 $t0, $12|rt, rd|Same caveat as mfc0.
eret|Exception Return|System||Returns from an exception to EPC.|PC <- EPC|eret||Has no delay slot, unlike jr.
`;

export const set = buildRisc(TABLE, [], 'VR4300', ['lw', 'sw', 'addiu', 'lui', 'ori', 'addu', 'beq', 'bne', 'jal', 'jr', 'sll', 'nop']);
