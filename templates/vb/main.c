// Virtual Boy starter: move the gem with the left D-pad. Draws straight into the framebuffers.
#include <stdint.h>

#define REG16(a) (*(volatile uint16_t *)(a))
#define REG8(a)  (*(volatile uint8_t *)(a))
#define INTPND REG16(0x0005F800)
#define INTCLR REG16(0x0005F804)
#define DPCTRL REG16(0x0005F822)
#define BRTA   REG16(0x0005F824)
#define BRTB   REG16(0x0005F826)
#define BRTC   REG16(0x0005F828)
#define REST   REG16(0x0005F82A)
#define XPCTRL REG16(0x0005F842)
#define SDLR   REG8(0x02000010)
#define SDHR   REG8(0x02000014)
#define SCR    REG8(0x02000028)

#define FRAMESTART 0x0010

// ROM header: title (20), reserved (5), maker (2), game code (4), version (1).
__attribute__((section(".rominfo"), used))
static const char rominfo[32] = "WEBTENDO STARTER    \0\0\0\0\0WTVWTE\0";

// The two buffers of each eye. Each is 384 columns of 64 bytes, 2 bits per pixel.
static uint8_t *const buffers[4] = {
    (uint8_t *)0x00000000, (uint8_t *)0x00008000, (uint8_t *)0x00010000, (uint8_t *)0x00018000,
};

static void plot(int x, int y, int shade) {
    for (int b = 0; b < 4; b++) {
        volatile uint8_t *p = buffers[b] + x * 64 + (y >> 2);
        int shift = (y & 3) * 2;
        *p = (*p & ~(3 << shift)) | (shade << shift);
    }
}

static void gem(int cx, int cy, int shade) {
    for (int dy = -8; dy <= 8; dy++) {
        int w = 8 - (dy < 0 ? -dy : dy);
        for (int dx = -w; dx <= w; dx++) plot(cx + dx, cy + dy, shade);
    }
}

static uint16_t keys(void) {
    SCR = 0x84;                  // start a hardware read
    while (SCR & 2) {}
    return (uint16_t)((SDHR << 8) | SDLR);
}

int main(void) {
    XPCTRL = 0;                  // drawing unit off: we own the framebuffers
    for (int b = 0; b < 4; b++)
        for (int i = 0; i < 0x6000; i++) buffers[b][i] = 0;

    BRTA = 32; BRTB = 64; BRTC = 32; REST = 0;
    DPCTRL = 0x0302;             // sync, refresh, display on

    int x = 192, y = 112;
    while (1) {
        gem(x, y, 3);
        while (!(INTPND & FRAMESTART)) {}
        INTCLR = FRAMESTART;

        uint16_t k = keys();
        int nx = x, ny = y;
        if ((k & 0x0200) && x > 10) nx -= 2;
        if ((k & 0x0100) && x < 373) nx += 2;
        if ((k & 0x0800) && y > 10) ny -= 2;
        if ((k & 0x0400) && y < 213) ny += 2;
        if (nx != x || ny != y) {
            gem(x, y, 0);
            x = nx;
            y = ny;
        }
    }
}
