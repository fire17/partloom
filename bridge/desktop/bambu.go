package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
)

// Drivers own discovery and the installed slicer. The receiver keeps
// session control, verification and explicit local approval independent.
type driver interface {
	findStudio() string
	discover() detection
	open(string) error
}
type bambu struct{}

var device driver = bambu{}

func (bambu) findStudio() string {
	var paths []string
	switch runtime.GOOS {
	case "windows":
		for _, base := range []string{os.Getenv("ProgramW6432"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
			if !filepath.IsAbs(base) {
				continue
			}
			for _, folder := range []string{"Bambu Studio", "BambuStudio", filepath.Join("Programs", "Bambu Studio")} {
				paths = append(paths, filepath.Join(base, folder, "bambu-studio.exe"))
			}
		}
	case "darwin":
		paths = []string{"/Applications/BambuStudio.app", "/Applications/Bambu Studio.app"}
	default:
		paths = []string{"/usr/bin/bambu-studio", "/usr/local/bin/bambu-studio", "/var/lib/flatpak/exports/bin/com.bambulab.BambuStudio"}
	}
	for _, p := range paths {
		if info, e := os.Stat(p); e == nil && (runtime.GOOS == "darwin" && info.IsDir() || info.Mode().IsRegular()) {
			return p
		}
	}
	return ""
}
func (b bambu) open(file string) error {
	p := b.findStudio()
	if p == "" {
		return errors.New("studio")
	}
	var args []string
	if runtime.GOOS == "darwin" {
		args = []string{"-a", p}
		p = "/usr/bin/open"
	}
	if file != "" {
		args = append(args, file)
	}
	return launch(p, args...)
}
