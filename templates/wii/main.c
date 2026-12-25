// Wii starter (libogc): move the marker with the Wii Remote D-pad. HOME exits.
// Uses a GameCube pad as well, so it can be driven without a Wii Remote.
#include <gccore.h>
#include <stdio.h>
#include <stdlib.h>
#include <wiiuse/wpad.h>

int main(void) {
    VIDEO_Init();
    PAD_Init();
    WPAD_Init();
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
        WPAD_ScanPads();
        PAD_ScanPads();
        u32 wii = WPAD_ButtonsDown(0);
        u16 gc = PAD_ButtonsDown(0);
        if ((wii & WPAD_BUTTON_HOME) || (gc & PAD_BUTTON_START)) exit(0);
        if (((wii & WPAD_BUTTON_LEFT) || (gc & PAD_BUTTON_LEFT)) && x > 2) x--;
        if (((wii & WPAD_BUTTON_RIGHT) || (gc & PAD_BUTTON_RIGHT)) && x < 70) x++;
        if (((wii & WPAD_BUTTON_UP) || (gc & PAD_BUTTON_UP)) && y > 4) y--;
        if (((wii & WPAD_BUTTON_DOWN) || (gc & PAD_BUTTON_DOWN)) && y < 24) y++;

        printf("\x1b[2J\x1b[2;2HHELLO WII\x1b[%d;%dH@", y, x);
        VIDEO_WaitVSync();
    }
}
