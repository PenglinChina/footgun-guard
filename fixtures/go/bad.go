package sample

import (
	"os"
)

type MyErr struct{ msg string }

func (e *MyErr) Error() string { return e.msg }

func nilIface() error {
	var p *MyErr
	if p != nil {
		return p
	}
	return nil
}

func leak(ch chan int) {
	go func() {
		<-ch
	}()
}

func share(a []int) []int {
	b := a[:]
	b = append(b, 1)
	return b
}

func nilMap() {
	var m map[string]int
	m["a"] = 1
}

func loop(fs []*os.File) {
	for _, f := range fs {
		defer f.Close()
	}
}

func assertString(x interface{}) string {
	return x.(string)
}

func narrow(x int64) int32 {
	return int32(x)
}
