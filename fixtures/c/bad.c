/* C 的正例样本：每条可自动检测的 footgun 各埋一处。 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <signal.h>

#define MAX(a, b) ((a) > (b) ? (a) : (b))

static int stop_flag;

static void on_sigint(int sig)
{
    (void)sig;
    stop_flag = 1;
}

/* C1 realloc 先覆盖后检查 */
void grow(char **buf, size_t n)
{
    *buf = realloc(*buf, n);
    if (*buf == NULL) {
        return;
    }
}

/* C2 数组退化 */
void clear(int arr[], size_t n)
{
    memset(arr, 0, sizeof(arr));
}

/* C3 无符号回绕 */
int small(size_t len)
{
    if (len - 1 < 10) {
        return 1;
    }
    return 0;
}

/* C4 返回局部地址 / 复合字面量悬空 */
int *bad_addr(void)
{
    int x = 3;
    return &x;
}

struct pair *bad_pair(void)
{
    return (struct pair[]){ { 1, 2 } };
}

/* C5 宏参数多次求值 */
int bump(int *v)
{
    return MAX(*v++, 2);
}

/* C6 信号处理函数写普通变量 */
void install(void)
{
    signal(SIGINT, on_sigint);
}

/* C7 写后读没有 fflush */
void roundtrip(FILE *fp)
{
    fprintf(fp, "hello\n");
    char line[64];
    fgets(line, sizeof(line), fp);
}

/* C8 strcpy */
void copy(const char *src, char *dst)
{
    strcpy(dst, src);
}

/* C10 sizeof 用 %d 打印 */
void show(void)
{
    printf("%d\n", sizeof(int));
}

/* C11 未初始化指针 */
void deref(void)
{
    char *raw;
    *raw = 'x';
}

/* C12 双重释放与释放后使用 */
void double_free(struct pair *p)
{
    free(p);
    p->a = 1;
    free(p);
}

/* C4 返回局部数组（退化） */
char *local_array(void)
{
    char buf[16];
    return buf;
}
