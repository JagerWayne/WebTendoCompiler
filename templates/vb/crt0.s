/* Startup: set the stack, copy .data, clear .bss, call main. */
    .section .text
    .global _start
_start:
    movhi   0x0501, r0, sp          /* top of 64 KB work RAM */
    addi    -64, sp, sp
    movhi   hi(__gp), r0, gp
    movea   lo(__gp), gp, gp

    movhi   hi(__data_load), r0, r6
    movea   lo(__data_load), r6, r6
    movhi   hi(__data_start), r0, r7
    movea   lo(__data_start), r7, r7
    movhi   hi(__data_end), r0, r8
    movea   lo(__data_end), r8, r8
    jr      2f
1:  ld.w    0[r6], r9
    st.w    r9, 0[r7]
    add     4, r6
    add     4, r7
2:  cmp     r8, r7
    bl      1b

    movhi   hi(__bss_start), r0, r7
    movea   lo(__bss_start), r7, r7
    movhi   hi(__bss_end), r0, r8
    movea   lo(__bss_end), r8, r8
    jr      4f
3:  st.w    r0, 0[r7]
    add     4, r7
4:  cmp     r8, r7
    bl      3b

    jal     _main
5:  br      5b

/* The CPU starts here (mirrored to 0xFFFFFFF0). */
    .section .reset, "ax"
    movhi   hi(_start), r0, r1
    movea   lo(_start), r1, r1
    jmp     [r1]
