package main

import (
	"errors"
	"syscall"
	"unsafe"
)

// Ask Windows where Documents lives, including OneDrive redirection.
func documents() (string, error) {
	var buffer [syscall.MAX_PATH]uint16
	result, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("SHGetFolderPathW").Call(0, 5, 0, 0, uintptr(unsafe.Pointer(&buffer[0])))
	if result != 0 || buffer[0] == 0 {
		return "", errors.New("Documents unavailable")
	}
	return syscall.UTF16ToString(buffer[:]), nil
}
