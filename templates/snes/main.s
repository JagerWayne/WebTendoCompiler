; SNES starter: move the gem with the D-pad.
.p816
.smart

.segment "ZEROPAGE"
px: .res 1
py: .res 1

.segment "CODE"
reset:
    sei
    clc
    xce                 ; native mode
    rep #$30
    .a16
    .i16
    ldx #$1FFF
    txs
    sep #$20
    .a8
    lda #$80
    sta $2100           ; screen off while loading
    stz $4200

    stz $2121           ; CGRAM colour 0: dark blue
    lda #$00
    sta $2122
    lda #$28
    sta $2122
    lda #129            ; sprite palette 0, colour 1: yellow
    sta $2121
    lda #$FF
    sta $2122
    lda #$03
    sta $2122

    lda #$80
    sta $2115           ; VRAM address steps after high byte
    ldx #$0000
    stx $2116
    ldx #$0000
:   lda gem,x
    sta $2118
    inx
    lda gem,x
    sta $2119
    inx
    cpx #32
    bne :-

    stz $2102           ; park every sprite below the screen
    stz $2103
    ldx #128
:   stz $2104
    lda #$F0
    sta $2104
    stz $2104
    stz $2104
    dex
    bne :-
    ldx #32
:   stz $2104
    dex
    bne :-

    stz $2101           ; 8x8 sprites, tiles at VRAM $0000
    lda #$10
    sta $212C           ; show sprites
    lda #120
    sta px
    lda #108
    sta py
    lda #$0F
    sta $2100           ; screen on
    lda #$81
    sta $4200           ; NMI + controller auto-read
forever:
    wai
    bra forever

nmi:
    sep #$20
    .a8
    lda $4210
:   lda $4212
    and #$01
    bne :-

    lda $4219           ; B Y Sel Start Up Down Left Right
    and #$08
    beq :+
    dec py
:   lda $4219
    and #$04
    beq :+
    inc py
:   lda $4219
    and #$02
    beq :+
    dec px
:   lda $4219
    and #$01
    beq :+
    inc px
:
    stz $2102
    stz $2103
    lda px
    sta $2104
    lda py
    sta $2104
    stz $2104           ; tile 0
    lda #$30            ; priority 3, palette 0
    sta $2104
    rti

irq:
    rti

gem:                    ; one 4bpp 8x8 tile, colour 1
    .byte $18,0, $3C,0, $7E,0, $FF,0, $FF,0, $7E,0, $3C,0, $18,0
    .res 16, 0

.segment "HEADER"
    .byte "WEBTENDO STARTER     "   ; 21 characters
    .byte $20, $00, $05, $00, $01, $00, $00
    .word $FFFF, $0000              ; checksum, filled in by the build

.segment "VECTORS"
    .word 0, 0, 0, 0, 0, nmi, 0, irq        ; native
    .word 0, 0, 0, 0, 0, 0, reset, irq      ; emulation
