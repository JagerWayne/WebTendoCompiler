// Switch starter (libnx): move the marker with the D-pad or left stick. + exits.
#include <switch.h>
#include <stdio.h>

int main(void) {
    consoleInit(NULL);
    padConfigureInput(1, HidNpadStyleSet_NpadStandard);
    PadState pad;
    padInitializeDefault(&pad);
    int x = 40, y = 20;

    while (appletMainLoop()) {
        padUpdate(&pad);
        u64 down = padGetButtonsDown(&pad);
        if (down & HidNpadButton_Plus) break;
        if ((down & HidNpadButton_AnyLeft) && x > 1) x--;
        if ((down & HidNpadButton_AnyRight) && x < 80) x++;
        if ((down & HidNpadButton_AnyUp) && y > 4) y--;
        if ((down & HidNpadButton_AnyDown) && y < 44) y++;

        consoleClear();
        printf("HELLO NINTENDO SWITCH\n+ to exit\n");
        printf("\x1b[%d;%dH@", y, x);
        consoleUpdate(NULL);
    }
    consoleExit(NULL);
    return 0;
}
