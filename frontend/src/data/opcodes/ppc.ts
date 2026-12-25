// Wii, GameCube and Wii U CPUs (PowerPC 750-class, big-endian, 32-bit integer forms). Paired-singles and VMX are not listed.
import { buildRisc } from './risc';

const TABLE = `
add|Add|Arithmetic||Adds two registers. add. also sets CR0 from the result.|rD <- rA + rB|add r3, r4, r5|rD, rA, rB|
subf|Subtract From|Arithmetic||Computes rB minus rA. The operand order is reversed from what you might expect.|rD <- rB - rA|subf r3, r4, r5|rD, rA, rB|subf r3, r4, r5 gives r5 minus r4.
addi|Add Immediate|Arithmetic||Adds a signed 16-bit immediate.|rD <- (r0 ? 0 : rA) + SIMM|addi r3, r1, 16|rD, rA, SIMM|If rA is r0 the value is literal zero, so addi r3, r0, 1 loads 1. li is the extended form.
addis|Add Immediate Shifted|Arithmetic||Adds the immediate shifted left 16 bits. lis is addis with rA = r0.|rD <- (r0 ? 0 : rA) + (SIMM << 16)|addis r3, r3, 0x1234|rD, rA, SIMM|Pair with ori to build a 32-bit constant.
mullw|Multiply Low Word|Arithmetic||Multiplies and keeps the low 32 bits.|rD <- (rA * rB)[31:0]|mullw r3, r4, r5|rD, rA, rB|
divw|Divide Word|Arithmetic||Signed divide.|rD <- rA / rB|divw r3, r4, r5|rD, rA, rB|The result is undefined when rB is zero.
and|AND|Bitwise||rA <- rS AND rB. The destination is rA, written first.|rA <- rS & rB|and r3, r4, r5|rA, rS, rB|
andi.|AND Immediate and Record|Bitwise||rA <- rS AND UIMM; always sets CR0.|rA <- rS & UIMM|andi. r3, r4, 0xff|rA, rS, UIMM|The dot form is the only one that sets CR0.
ori|OR Immediate|Bitwise||rA <- rS OR UIMM. The immediate is unsigned.|rA <- rS OR UIMM|ori r3, r3, 0x5678|rA, rS, UIMM|nop is ori 0, 0, 0.
or|OR|Bitwise||rA <- rS OR rB.|rA <- rS OR rB|or r3, r4, r4|rA, rS, rB|or rA, rS, rS is the usual register copy (mr).
xor|XOR|Bitwise||rA <- rS XOR rB.|rA <- rS ^ rB|xor r3, r4, r5|rA, rS, rB|
slw|Shift Left Word|Shift||rA <- rS << rB; shift amounts of 32 or more give 0.|rA <- rS << rB|slw r3, r4, r5|rA, rS, rB|
srw|Shift Right Word|Shift||rA <- rS >> rB, logical.|rA <- rS >> rB|srw r3, r4, r5|rA, rS, rB|
srawi|Shift Right Algebraic Immediate|Shift||rA <- rS >> SH with sign fill.|rA <- rS >>a SH|srawi r3, r4, 2|rA, rS, SH|Sets the carry bit when a negative value loses one-bits.
rlwinm|Rotate Left Word Immediate then AND with Mask|Bitwise||Rotates a 32-bit word, then ANDs it with a mask. slwi, srwi and clrlwi are extended forms.|rA <- ROTL32(rS, SH) AND MASK(MB, ME)|rlwinm r3, r4, 2, 0, 29|rA, rS, SH, MB, ME|Prefer the extended forms to working out the mask by hand.
cmpw|Compare Word|Compare||Compares two signed words and sets a condition register field.|CR[field] <- compare(rA, rB)|cmpw r3, r4|rA, rB|Without a field, CR0 is used.
cmpwi|Compare Word Immediate|Compare||Compares with a signed immediate.|CR[field] <- compare(rA, SIMM)|cmpwi r3, 0|rA, SIMM|
cmplwi|Compare Logical Word Immediate|Compare||Unsigned compare with an immediate.|CR[field] <- ucompare(rA, UIMM)|cmplwi r3, 16|rA, UIMM|
lwz|Load Word and Zero|Load/Store||Loads a 32-bit word.|rD <- mem32[(r0 ? 0 : rA) + d]|lwz r3, 8(r1)|rD, d(rA)|Stack data sits at offsets from r1 under the usual ABI.
lwzu|Load Word and Zero with Update|Load/Store||Loads a word and writes the address back to rA.|rD <- mem32[rA + d]; rA <- rA + d|lwzu r3, 4(r4)|rD, d(rA)|rA must not be r0 or the same as rD.
lbz|Load Byte and Zero|Load/Store||Loads one byte, zero-extended.|rD <- zero_extend(mem8[(r0 ? 0 : rA) + d])|lbz r3, 0(r4)|rD, d(rA)|
lhz|Load Halfword and Zero|Load/Store||Loads 16 bits, zero-extended.|rD <- zero_extend(mem16[(r0 ? 0 : rA) + d])|lhz r3, 2(r4)|rD, d(rA)|
stw|Store Word|Load/Store||Stores a 32-bit word.|mem32[(r0 ? 0 : rA) + d] <- rS|stw r3, 8(r1)|rS, d(rA)|Big-endian: byte 0 is the most significant.
stwu|Store Word with Update|Load/Store||Stores a word and writes the new address back to rA. Builds a stack frame.|mem32[rA + d] <- rS; rA <- rA + d|stwu r1, -16(r1)|rS, d(rA)|rA must not be r0.
stb|Store Byte|Load/Store||Stores the low 8 bits of rS.|mem8[(r0 ? 0 : rA) + d] <- rS[7:0]|stb r3, 0(r4)|rS, d(rA)|
sth|Store Halfword|Load/Store||Stores the low 16 bits of rS.|mem16[(r0 ? 0 : rA) + d] <- rS[15:0]|sth r3, 2(r4)|rS, d(rA)|
b|Branch|Branch||Branches to a target. With lk set (bl) it also saves the return address in LR.|PC <- target; bl also sets LR <- next|bl func|target|Use the absolute form (ba, bla) only for fixed addresses.
beq|Branch if Equal|Branch||Branches if the EQ bit of the chosen CR field is set.|if CR[field].EQ then PC <- target|beq label|target|Follows a compare: set CR with cmpw or cmpwi first.
bne|Branch if Not Equal|Branch||Branches if the EQ bit is clear.|if CR[field].EQ == 0 then PC <- target|bne label|target|
blr|Branch to Link Register|Branch||Jumps to LR. This is the function return.|PC <- LR|blr||Return from a function.
bctr|Branch to Count Register|Branch||Jumps to CTR.|PC <- CTR|bctr||Used for jump tables.
bctrl|Branch to Count Register and Link|Call||Calls the address in CTR and saves the return address in LR.|LR <- next; PC <- CTR|bctrl||The usual indirect call.
bdnz|Branch if Decrement CTR Nonzero|Branch||Decrements CTR and branches if it is not zero.|CTR <- CTR - 1; if CTR != 0 then PC <- target|bdnz loop|target|Load CTR with mtctr first.
mflr|Move From Link Register|Special||rD <- LR.|rD <- LR|mflr r0|rD|Save LR before calling another function; restore it before blr.
mtlr|Move To Link Register|Special||LR <- rS.|LR <- rS|mtlr r0|rS|
mtctr|Move To Count Register|Special||CTR <- rS.|CTR <- rS|mtctr r12|rS|Needed before bctr, bctrl or bdnz.
mr|Move Register|Special||rA <- rS. Extended form of or rA, rS, rS.|rA <- rS|mr r3, r4|rA, rS|
li|Load Immediate|Special||rD <- SIMM. Extended form of addi rD, 0, SIMM.|rD <- SIMM|li r3, 1|rD, SIMM|The r0 here is literal zero.
lis|Load Immediate Shifted|Special||rD <- SIMM << 16. Extended form of addis rD, 0, SIMM.|rD <- SIMM << 16|lis r3, 0x8000|rD, SIMM|
nop|No Operation|Special||Does nothing. Assembles to ori 0, 0, 0.|none|nop||
`;

export const set = buildRisc(TABLE, [], 'PowerPC', ['addi', 'addis', 'li', 'lis', 'lwz', 'stw', 'stwu', 'mflr', 'mtlr', 'blr', 'bl', 'cmpwi'], { bl: 'b' });
