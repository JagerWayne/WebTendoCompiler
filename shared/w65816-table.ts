// mnemonic:mode, 16 per row. Modes are keys of SIZE/FMT below; "raw" opcodes are emitted as .byte.
export const TABLE = `
brk:raw ora:idx cop:raw ora:sr tsb:dp ora:dp asl:dp ora:idl php:imp ora:imm_m asl:acc phd:imp tsb:abs ora:abs asl:abs ora:long
bpl:rel ora:idy ora:ind ora:sry trb:dp ora:dpx asl:dpx ora:idly clc:imp ora:absy inc:acc tcs:imp trb:abs ora:absx asl:absx ora:longx
jsr:abs and:idx jsl:long and:sr bit:dp and:dp rol:dp and:idl plp:imp and:imm_m rol:acc pld:imp bit:abs and:abs rol:abs and:long
bmi:rel and:idy and:ind and:sry bit:dpx and:dpx rol:dpx and:idly sec:imp and:absy dec:acc tsc:imp bit:absx and:absx rol:absx and:longx
rti:imp eor:idx wdm:raw eor:sr mvp:raw eor:dp lsr:dp eor:idl pha:imp eor:imm_m lsr:acc phk:imp jmp:abs eor:abs lsr:abs eor:long
bvc:rel eor:idy eor:ind eor:sry mvn:raw eor:dpx lsr:dpx eor:idly cli:imp eor:absy phy:imp tcd:imp jml:long eor:absx lsr:absx eor:longx
rts:imp adc:idx per:raw adc:sr stz:dp adc:dp ror:dp adc:idl pla:imp adc:imm_m ror:acc rtl:imp jmp:absi adc:abs ror:abs adc:long
bvs:rel adc:idy adc:ind adc:sry stz:dpx adc:dpx ror:dpx adc:idly sei:imp adc:absy ply:imp tdc:imp jmp:absix adc:absx ror:absx adc:longx
bra:rel sta:idx brl:raw sta:sr sty:dp sta:dp stx:dp sta:idl dey:imp bit:imm_m txa:imp phb:imp sty:abs sta:abs stx:abs sta:long
bcc:rel sta:idy sta:ind sta:sry sty:dpx sta:dpx stx:dpy sta:idly tya:imp sta:absy txs:imp txy:imp stz:abs sta:absx stz:absx sta:longx
ldy:imm_x lda:idx ldx:imm_x lda:sr ldy:dp lda:dp ldx:dp lda:idl tay:imp lda:imm_m tax:imp plb:imp ldy:abs lda:abs ldx:abs lda:long
bcs:rel lda:idy lda:ind lda:sry ldy:dpx lda:dpx ldx:dpy lda:idly clv:imp lda:absy tsx:imp tyx:imp ldy:absx lda:absx ldx:absy lda:longx
cpy:imm_x cmp:idx rep:imm8 cmp:sr cpy:dp cmp:dp dec:dp cmp:idl iny:imp cmp:imm_m dex:imp wai:imp cpy:abs cmp:abs dec:abs cmp:long
bne:rel cmp:idy cmp:ind cmp:sry pei:ind cmp:dpx dec:dpx cmp:idly cld:imp cmp:absy phx:imp stp:imp jml:absl cmp:absx dec:absx cmp:longx
cpx:imm_x sbc:idx sep:imm8 sbc:sr cpx:dp sbc:dp inc:dp sbc:idl inx:imp sbc:imm_m nop:imp xba:imp cpx:abs sbc:abs inc:abs sbc:long
beq:rel sbc:idy sbc:ind sbc:sry pea:word sbc:dpx inc:dpx sbc:idly sed:imp sbc:absy plx:imp xce:imp jsr:absix sbc:absx inc:absx sbc:longx
`.trim().split(/\s+/).map((s) => s.split(':') as [string, string]);
