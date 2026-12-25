@ Cartridge header and startup. The build fills in the header checksum.
    .section .crt0, "ax"
    .global _start
    .arm
_start:
    b       boot
    .space  156                 @ logo area (not needed by emulators)
    .ascii  "WEBTENDO\0\0\0\0"  @ title
    .ascii  "WTCE"              @ game code
    .ascii  "00"                @ maker
    .byte   0x96, 0, 0
    .space  7
    .byte   0                   @ version
    .byte   0                   @ checksum
    .space  2
boot:
    ldr     sp, =0x03007F00
    ldr     r0, =__data_load    @ copy initialised variables to RAM
    ldr     r1, =__data_start
    ldr     r2, =__data_end
1:  cmp     r1, r2
    ldrlo   r3, [r0], #4
    strlo   r3, [r1], #4
    blo     1b
    ldr     r1, =__bss_start    @ zero the rest
    ldr     r2, =__bss_end
    mov     r3, #0
2:  cmp     r1, r2
    strlo   r3, [r1], #4
    blo     2b
    ldr     r0, =main
    bx      r0
