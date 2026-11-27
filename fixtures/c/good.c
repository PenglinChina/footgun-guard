/* C 的反例样本：干净的写法必须零发现。 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <signal.h>

static inline int max_int(int a, int b)
{
    return a > b ? a : b;
}

static volatile sig_atomic_t stop_flag;

static void on_sigint(int sig)
{
    (void)sig;
    stop_flag = 1;
}

int grow(char **buf, size_t n)
{
    char *next = realloc(*buf, n);
    if (next == NULL) {
        return -1;
    }
    *buf = next;
    return 0;
}

void clear(int *arr, size_t len, size_t count)
{
    memset(arr, 0, len * count);
}

int small(size_t len)
{
    if (len == 0 || len - 1 >= 10) {
        return 0;
    }
    return 1;
}

int keep(void)
{
    static int x = 3;
    return x;
}

int bump(int value)
{
    return max_int(value, 2);
}

void roundtrip(FILE *fp)
{
    fprintf(fp, "hello\n");
    fflush(fp);
    fseek(fp, 0, SEEK_SET);
    char line[64];
    if (fgets(line, sizeof(line), fp) == NULL) {
        return;
    }
}

int copy(const char *src, char *dst, size_t cap)
{
    int written = snprintf(dst, cap, "%s", src);
    return written >= 0 && (size_t)written < cap ? 0 : -1;
}

void show(void)
{
    printf("%zu\n", sizeof(int));
}

int deref(void)
{
    char *raw = NULL;
    raw = malloc(4);
    if (raw == NULL) {
        return -1;
    }
    *raw = 'x';
    free(raw);
    raw = NULL;
    return 0;
}

void install(void)
{
    signal(SIGINT, on_sigint);
}

char *static_array(void)
{
    static char buf[16];
    return buf;
}
