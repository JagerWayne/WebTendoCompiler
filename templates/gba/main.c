/* GBA starter: move the square with the D-pad. Hold A to move faster. */
#define REG_DISPCNT (*(volatile unsigned short *)0x04000000)
#define REG_VCOUNT  (*(volatile unsigned short *)0x04000006)
#define REG_KEYS    (*(volatile unsigned short *)0x04000130)
#define VRAM        ((volatile unsigned short *)0x06000000)

#define RGB(r, g, b) ((r) | ((g) << 5) | ((b) << 10))
#define SIZE 12

static void rect(int x, int y, unsigned short colour) {
    for (int j = 0; j < SIZE; j++)
        for (int i = 0; i < SIZE; i++)
            VRAM[(y + j) * 240 + x + i] = colour;
}

static void vsync(void) {
    while (REG_VCOUNT >= 160) {}
    while (REG_VCOUNT < 160) {}
}

int main(void) {
    REG_DISPCNT = 0x0403; /* mode 3 bitmap, BG2 on */
    for (int i = 0; i < 240 * 160; i++) VRAM[i] = RGB(0, 0, 10);

    int x = 114, y = 74;
    for (;;) {
        vsync();
        rect(x, y, RGB(0, 0, 10));
        unsigned keys = ~REG_KEYS;
        int speed = (keys & 1) ? 3 : 1;
        if ((keys & 0x40) && y >= speed) y -= speed;
        if ((keys & 0x80) && y + SIZE + speed <= 160) y += speed;
        if ((keys & 0x20) && x >= speed) x -= speed;
        if ((keys & 0x10) && x + SIZE + speed <= 240) x += speed;
        rect(x, y, RGB(31, 28, 4));
    }
}
