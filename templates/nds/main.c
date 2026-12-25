// Nintendo DS starter (libnds): move the marker with the D-pad, or drag it on the touch screen.
#include <nds.h>
#include <stdio.h>

int main(void) {
    consoleDemoInit();   // text console on the bottom screen
    int x = 16, y = 12;

    while (pmMainLoop()) {
        scanKeys();
        u32 held = keysHeld();
        if (held & KEY_START) break;
        if ((held & KEY_LEFT) && x > 0) x--;
        if ((held & KEY_RIGHT) && x < 31) x++;
        if ((held & KEY_UP) && y > 3) y--;
        if ((held & KEY_DOWN) && y < 23) y++;
        if (held & KEY_TOUCH) {
            touchPosition touch;
            touchRead(&touch);
            x = touch.px / 8;
            y = touch.py / 8 < 3 ? 3 : touch.py / 8;
        }

        consoleClear();
        printf("HELLO NINTENDO DS\nD-pad or touch to move\n");
        printf("\x1b[%d;%dH@", y, x);
        swiWaitForVBlank();
    }
    return 0;
}
