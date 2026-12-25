; Game Boy Color starter: move the gem with the D-pad.
SECTION "entry", ROM0[$100]
    nop
    jp Start
    ds $150 - @, 0          ; header, written by rgbfix

SECTION "main", ROM0[$150]
Start:
    di
    ld sp, $E000
.waitOff:
    ldh a, [$FF44]
    cp 144
    jr c, .waitOff
    xor a
    ldh [$FF40], a          ; LCD off

    ld hl, $8000
    ld bc, $1C00
.clearVram:
    xor a
    ld [hl+], a
    dec bc
    ld a, b
    or c
    jr nz, .clearVram

    ld hl, $8010            ; tile 1
    ld de, Gem
    ld b, 16
.copy:
    ld a, [de]
    ld [hl+], a
    inc de
    dec b
    jr nz, .copy

    ld hl, $FE00
    ld b, 160
    xor a
.clearOam:
    ld [hl+], a
    dec b
    jr nz, .clearOam

    ld hl, $FE00
    ld a, 80
    ld [hl+], a             ; y
    ld [hl+], a             ; x
    ld a, 1
    ld [hl+], a             ; tile
    xor a
    ld [hl], a

    ld a, $80               ; background palette 0: dark blue
    ldh [$FF68], a
    ld a, $00
    ldh [$FF69], a
    ld a, $28
    ldh [$FF69], a

    ld a, $80               ; sprite palette 0: clear, -, orange, yellow
    ldh [$FF6A], a
    ld hl, SpritePalette
    ld b, 8
.palette:
    ld a, [hl+]
    ldh [$FF6B], a
    dec b
    jr nz, .palette

    ld a, $93
    ldh [$FF40], a

Loop:
.leaveVblank:
    ldh a, [$FF44]
    cp 144
    jr nc, .leaveVblank
.waitVblank:
    ldh a, [$FF44]
    cp 144
    jr c, .waitVblank

    ld a, $20
    ldh [$FF00], a
    ldh a, [$FF00]
    ldh a, [$FF00]
    cpl
    ld b, a                 ; bit 0 right, 1 left, 2 up, 3 down

    ld hl, $FE00
    bit 2, b
    jr z, .noUp
    dec [hl]
.noUp:
    bit 3, b
    jr z, .noDown
    inc [hl]
.noDown:
    inc hl
    bit 1, b
    jr z, .noLeft
    dec [hl]
.noLeft:
    bit 0, b
    jr z, Loop
    inc [hl]
    jr Loop

SpritePalette:
    dw $0000, $7FFF, $021F, $03FF

Gem:
    dw `00033000
    dw `00333300
    dw `03322330
    dw `33222233
    dw `33222233
    dw `03322330
    dw `00333300
    dw `00033000
