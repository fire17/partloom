//go:build !windows

package main

import (
	"os"
	"path/filepath"
)

func documents() (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, "Documents"), err
}
