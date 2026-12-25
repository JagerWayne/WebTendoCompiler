// Nintendo 3DS starter (libctru): move the marker with the Circle Pad or D-pad. START exits.
#include <3ds.h>
#include <stdio.h>

int main(void) {
    gfxInitDefault();
    consoleInit(GFX_TOP, NULL);
    int x = 24, y = 14;

    while (aptMainLoop()) {
        hidScanInput();
        u32 held = hidKeysHeld();
        if (held & KEY_START) break;
        if ((held & KEY_LEFT) && x > 1) x--;
        if ((held & KEY_RIGHT) && x < 50) x++;
        if ((held & KEY_UP) && y > 4) y--;
        if ((held & KEY_DOWN) && y < 30) y++;

        consoleClear();
        printf("HELLO NINTENDO 3DS\nSTART to exit\n");
        printf("\x1b[%d;%dH@", y, x);
        gfxFlushBuffers();
        gfxSwapBuffers();
        gspWaitForVBlank();
    }
    gfxExit();
    return 0;
}
