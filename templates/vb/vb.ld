/* Virtual Boy layout: 128 KB ROM with the reset vector in its last 16 bytes. */
ENTRY(_start)
MEMORY
{
    wram (rwx) : ORIGIN = 0x05000000, LENGTH = 64K
    rom  (rx)  : ORIGIN = 0x07000000, LENGTH = 128K
}
SECTIONS
{
    .text : { *(.text*) *(.rodata*) . = ALIGN(4); } > rom
    .data : {
        __data_start = .;
        __gp = . + 0x8000;
        *(.data*) *(.sdata*)
        . = ALIGN(4);
        __data_end = .;
    } > wram AT > rom
    __data_load = LOADADDR(.data);
    .bss (NOLOAD) : {
        __bss_start = .;
        *(.sbss*) *(.bss*) *(COMMON)
        . = ALIGN(4);
        __bss_end = .;
    } > wram
    .rominfo 0x0701FDE0 : { KEEP(*(.rominfo)) } > rom
    .reset 0x0701FFF0 : { KEEP(*(.reset)) } > rom
}
