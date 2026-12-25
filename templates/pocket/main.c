// Analogue Pocket starter (GBDK-2020): move the gem with the D-pad. Hold A to move faster.
#include <gb/gb.h>
#include <stdint.h>

// One 8x8 tile, two bytes per row.
static const uint8_t gem[16] = {
    0x18, 0x18, 0x3C, 0x24, 0x7E, 0x42, 0xFF, 0x81,
    0xFF, 0x81, 0x7E, 0x42, 0x3C, 0x24, 0x18, 0x18,
};

void main(void) {
    uint8_t x = 84, y = 80;

    set_sprite_data(0, 1, gem);
    set_sprite_tile(0, 0);
    SHOW_SPRITES;
    DISPLAY_ON;

    while (1) {
        uint8_t keys = joypad();
        uint8_t speed = (keys & J_A) ? 2 : 1;
        if ((keys & J_LEFT) && x > 8) x -= speed;
        if ((keys & J_RIGHT) && x < 160) x += speed;
        if ((keys & J_UP) && y > 16) y -= speed;
        if ((keys & J_DOWN) && y < 152) y += speed;
        move_sprite(0, x, y);
        vsync();
    }
}
