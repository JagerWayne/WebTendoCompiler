; NES starter: move the gem with the D-pad. Hold A to move faster.
.segment "HEADER"
    .byte "NES", $1A, 2, 1, $00, $00    ; 32K PRG, 8K CHR, mapper 0

.segment "ZEROPAGE"
px:     .res 1
py:     .res 1
pad:    .res 1
speed:  .res 1

.segment "CODE"
reset:
    sei
    cld
    ldx #$FF
    txs
    inx
    stx $2000
    stx $2001
    bit $2002
:   bit $2002
    bpl :-
:   bit $2002
    bpl :-

    lda #$3F            ; palettes start at $3F00
    sta $2006
    ldx #$00
    stx $2006
:   lda palette,x
    sta $2007
    inx
    cpx #32
    bne :-

    lda #$FF            ; hide all sprites
    ldx #0
:   sta $0200,x
    inx
    bne :-

    lda #120
    sta px
    sta py
    lda #$80            ; enable NMI
    sta $2000
    lda #$1E            ; show background and sprites
    sta $2001
forever:
    jmp forever

nmi:
    lda #$02            ; copy sprite buffer to OAM
    sta $4014

    lda #1              ; read controller 1
    sta $4016
    lda #0
    sta $4016
    ldx #8
:   lda $4016
    lsr a
    rol pad             ; A B Select Start Up Down Left Right
    dex
    bne :-

    lda #1
    sta speed
    lda pad
    and #$80            ; A
    beq :+
    lda #3
    sta speed
:
    lda pad
    and #$08            ; up
    beq :+
    lda py
    sec
    sbc speed
    sta py
:   lda pad
    and #$04            ; down
    beq :+
    lda py
    clc
    adc speed
    sta py
:   lda pad
    and #$02            ; left
    beq :+
    lda px
    sec
    sbc speed
    sta px
:   lda pad
    and #$01            ; right
    beq :+
    lda px
    clc
    adc speed
    sta px
:
    lda py
    sta $0200
    lda #1              ; tile 1
    sta $0201
    lda #0
    sta $0202
    lda px
    sta $0203
    lda #0
    sta $2005           ; reset scroll
    sta $2005
    rti

irq:
    rti

palette:
    .byte $02,$12,$22,$30, $02,$12,$22,$30, $02,$12,$22,$30, $02,$12,$22,$30
    .byte $02,$28,$27,$30, $02,$16,$27,$30, $02,$16,$27,$30, $02,$16,$27,$30

.segment "VECTORS"
    .word nmi, reset, irq

.segment "CHARS"
    .res 16, 0                                  ; tile 0: blank
    .byte $18,$3C,$7E,$FF,$FF,$7E,$3C,$18       ; tile 1: gem
    .byte $00,$10,$30,$70,$00,$00,$00,$00
    .res 8192 - 32, 0
