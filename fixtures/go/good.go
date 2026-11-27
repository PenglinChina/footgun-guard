package sample

import (
	"os"
)

type MyErr struct{ msg string }

func (e *MyErr) Error() string { return e.msg }

func nilIface(fail bool) error {
	if !fail {
		return nil
	}
	return &MyErr{msg: "failed"}
}

func leak(ch chan int, done <-chan struct{}) {
	go func() {
		select {
		case <-ch:
		case <-done:
		}
	}()
}

func share(a []int) []int {
	b := make([]int, len(a))
	copy(b, a)
	b = append(b, 1)
	return b
}

func nilMap() {
	m := make(map[string]int)
	m["a"] = 1
}

func loop(fs []*os.File) {
	for _, f := range fs {
		f.Close()
	}
}

func assertString(x interface{}) (string, bool) {
	s, ok := x.(string)
	return s, ok
}

func narrow(x int64) int32 {
	if x > 1<<31-1 || x < -(1<<31) {
		return 0
	}
	return int32(x)
}
