ENTRY(_start)
MEMORY {
    ROM (rx)    : ORIGIN = 0x08000000, LENGTH = 32M
    IWRAM (rwx) : ORIGIN = 0x03000000, LENGTH = 32K - 256
    EWRAM (rwx) : ORIGIN = 0x02000000, LENGTH = 256K
}
SECTIONS {
    .text : {
        KEEP(*(.crt0))
        *(.text*) *(.rodata*)
        . = ALIGN(4);
    } > ROM
    .data : {
        __data_start = .;
        *(.data*) *(.iwram*)
        . = ALIGN(4);
        __data_end = .;
    } > IWRAM AT> ROM
    __data_load = LOADADDR(.data);
    .bss (NOLOAD) : {
        __bss_start = .;
        *(.bss*) *(COMMON)
        . = ALIGN(4);
        __bss_end = .;
    } > IWRAM
    /DISCARD/ : { *(.ARM.exidx*) *(.ARM.attributes) *(.comment) }
}
