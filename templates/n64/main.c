// Nintendo 64 starter (libdragon): move the square with the D-pad or stick. Hold A to move faster.
#include <libdragon.h>

int main(void) {
    display_init(RESOLUTION_320x240, DEPTH_16_BPP, 3, GAMMA_NONE, FILTERS_RESAMPLE);
    joypad_init();

    int x = 152, y = 112;
    while (1) {
        joypad_poll();
        joypad_inputs_t pad = joypad_get_inputs(JOYPAD_PORT_1);
        int speed = pad.btn.a ? 4 : 2;
        if (pad.btn.d_left || pad.stick_x < -30) x -= speed;
        if (pad.btn.d_right || pad.stick_x > 30) x += speed;
        if (pad.btn.d_up || pad.stick_y > 30) y -= speed;
        if (pad.btn.d_down || pad.stick_y < -30) y += speed;
        x = x < 0 ? 0 : x > 304 ? 304 : x;
        y = y < 0 ? 0 : y > 224 ? 224 : y;

        surface_t *screen = display_get();
        graphics_fill_screen(screen, graphics_make_color(16, 24, 48, 255));
        graphics_draw_text(screen, 100, 20, "HELLO NINTENDO 64");
        graphics_draw_box(screen, x, y, 16, 16, graphics_make_color(255, 200, 64, 255));
        display_show(screen);
    }
}
