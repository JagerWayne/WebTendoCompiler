// Wii U starter (wut): move the marker with the GamePad D-pad. HOME returns to the menu.
#include <coreinit/cache.h>
#include <coreinit/screen.h>
#include <coreinit/thread.h>
#include <coreinit/time.h>
#include <malloc.h>
#include <vpad/input.h>
#include <whb/proc.h>

int main(void) {
    WHBProcInit();
    OSScreenInit();
    uint32_t tvSize = OSScreenGetBufferSizeEx(SCREEN_TV);
    uint32_t padSize = OSScreenGetBufferSizeEx(SCREEN_DRC);
    void *tv = memalign(0x100, tvSize);
    void *pad = memalign(0x100, padSize);
    OSScreenSetBufferEx(SCREEN_TV, tv);
    OSScreenSetBufferEx(SCREEN_DRC, pad);
    OSScreenEnableEx(SCREEN_TV, TRUE);
    OSScreenEnableEx(SCREEN_DRC, TRUE);

    int x = 20, y = 8;
    while (WHBProcIsRunning()) {
        VPADStatus status;
        if (VPADRead(VPAD_CHAN_0, &status, 1, NULL) > 0) {
            if ((status.trigger & VPAD_BUTTON_LEFT) && x > 0) x--;
            if ((status.trigger & VPAD_BUTTON_RIGHT) && x < 60) x++;
            if ((status.trigger & VPAD_BUTTON_UP) && y > 2) y--;
            if ((status.trigger & VPAD_BUTTON_DOWN) && y < 17) y++;
        }
        for (int screen = SCREEN_TV; screen <= SCREEN_DRC; screen++) {
            OSScreenClearBufferEx(screen, 0x10184000);
            OSScreenPutFontEx(screen, 0, 0, "HELLO WII U");
            OSScreenPutFontEx(screen, x, y, "@");
        }
        DCFlushRange(tv, tvSize);
        DCFlushRange(pad, padSize);
        OSScreenFlipBuffersEx(SCREEN_TV);
        OSScreenFlipBuffersEx(SCREEN_DRC);
        OSSleepTicks(OSMillisecondsToTicks(16));
    }

    OSScreenShutdown();
    free(tv);
    free(pad);
    WHBProcShutdown();
    return 0;
}
