// GameCube starter (libogc): move the marker with the D-pad. START exits.
#include <gccore.h>
#include <stdio.h>
#include <stdlib.h>

int main(void) {
    VIDEO_Init();
    PAD_Init();
    GXRModeObj *mode = VIDEO_GetPreferredMode(NULL);
    void *frame = MEM_K0_TO_K1(SYS_AllocateFramebuffer(mode));
    console_init(frame, 20, 20, mode->fbWidth, mode->xfbHeight, mode->fbWidth * VI_DISPLAY_PIX_SZ);
    VIDEO_Configure(mode);
    VIDEO_SetNextFramebuffer(frame);
    VIDEO_SetBlack(false);
    VIDEO_Flush();
    VIDEO_WaitVSync();

    int x = 30, y = 12;
    while (1) {
        PAD_ScanPads();
        u16 down = PAD_ButtonsDown(0);
        if (down & PAD_BUTTON_START) exit(0);
        if ((down & PAD_BUTTON_LEFT) && x > 2) x--;
        if ((down & PAD_BUTTON_RIGHT) && x < 70) x++;
        if ((down & PAD_BUTTON_UP) && y > 4) y--;
        if ((down & PAD_BUTTON_DOWN) && y < 24) y++;

        printf("\x1b[2J\x1b[2;2HHELLO GAMECUBE\x1b[%d;%dH@", y, x);
        VIDEO_WaitVSync();
    }
}
