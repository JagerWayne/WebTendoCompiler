// Game Boy Color C starter (GBDK-2020): move the gem with the D-pad. Press A to change its colour.
#include <gb/gb.h>
#include <gb/cgb.h>
#include <stdint.h>

// One 8x8 tile, two bytes per row.
static const uint8_t gem[16] = {
    0x18, 0x18, 0x3C, 0x24, 0x7E, 0x42, 0xFF, 0x81,
    0xFF, 0x81, 0x7E, 0x42, 0x3C, 0x24, 0x18, 0x18,
};

static const palette_color_t background[4] = { RGB(2, 2, 8), RGB(6, 6, 14), RGB(12, 12, 20), RGB(31, 31, 31) };
// Colour 0 of a sprite is see-through.
static const palette_color_t gems[2][4] = {
    { 0, RGB(31, 28, 4), RGB(31, 16, 0), RGB(31, 31, 20) },
    { 0, RGB(4, 31, 20), RGB(0, 16, 31), RGB(20, 31, 31) },
};

void main(void) {
    uint8_t x = 84, y = 80, colour = 0, before = 0;

    set_bkg_palette(0, 1, background);
    set_sprite_palette(0, 1, gems[0]);
    set_sprite_data(0, 1, gem);
    set_sprite_tile(0, 0);
    SHOW_BKG;
    SHOW_SPRITES;
    DISPLAY_ON;

    while (1) {
        uint8_t keys = joypad();
        if ((keys & J_A) && !(before & J_A)) {
            colour ^= 1;
            set_sprite_palette(0, 1, gems[colour]);
        }
        before = keys;
        if ((keys & J_LEFT) && x > 8) x--;
        if ((keys & J_RIGHT) && x < 160) x++;
        if ((keys & J_UP) && y > 16) y--;
        if ((keys & J_DOWN) && y < 152) y++;
        move_sprite(0, x, y);
        vsync();
    }
}
