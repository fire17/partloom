package main

import (
	"bytes"
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestBambu(t *testing.T) {
	msg := "NOTIFY * HTTP/1.1\r\nNT: urn:bambulab-com:device:3dprinter:1\r\nDevModel.bambu.com: N7\r\nUSN: hidden\r\nLocation: http://example.invalid/\r\n"
	for m, want := range map[string]string{msg: "P2S", strings.Replace(msg, "N7", "P2S", 1): "P2S", strings.Replace(msg, "N7", "N1", 1): "other", msg + "NTS: ssdp:byebye\r\n": "", strings.Replace(msg, "3dprinter", "tv", 1): "", "HTTP/1.1 200 OK\r\nst: urn:bambulab-com:device:3dprinter:1\r\ndevmodel.bambu.com:n7\r\n": "P2S"} {
		if model([]byte(m)) != want {
			t.Fatalf("expected %s", want)
		}
	}
	n := []*net.IPNet{{IP: net.IPv4(192, 168, 1, 3), Mask: net.CIDRMask(24, 32)}}
	if !fromLAN(net.ParseIP("192.168.1.5"), n) || fromLAN(net.ParseIP("192.168.2.8"), n) || fromLAN(net.ParseIP("127.0.0.1"), n) {
		t.Fatal("unexpected subnet")
	}
}
func TestVerifiedSTL(t *testing.T) {
	dir := t.TempDir()
	b, err := bundle.ReadFile("assets/test.stl")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"../../outside", "run.exe", ""} {
		if save(dir, id, digest(b), b) == nil {
			t.Fatal("accepted an arbitrary path")
		}
	}
	if save(dir, testName, "bad", b) == nil || save(dir, testName, digest(b), b[1:]) == nil {
		t.Fatal("bad checksum")
	}
	if save(dir, testName, digest(b), b) != nil || save(dir, testName, digest(b), b) != nil {
		t.Fatal("verified retry failed")
	}
	filename := filepath.Join(dir, testName+".stl")
	if err := os.WriteFile(filename, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if save(dir, testName, digest(b), b) == nil {
		t.Fatal("overwrote different file")
	}
}
func TestDashboard(t *testing.T) {
	a := app{origin: "http://127.0.0.1:34344", token: "sample", inbox: t.TempDir(), saved: map[string]string{}}
	for _, v := range []struct {
		path, origin, token string
		code                int
	}{
		{"/local/test", a.origin, "", 403}, {"/local/test", "https://example.org", a.token, 403}, {"/local/test", a.origin, a.token, 200}, {"/local/exec", a.origin, a.token, 404}} {
		r := httptest.NewRequest("POST", a.origin+v.path, bytes.NewReader(nil))
		r.Header.Set("Origin", v.origin)
		r.Header.Set("X-Session", v.token)
		w := httptest.NewRecorder()
		a.handler().ServeHTTP(w, r)
		if w.Code != v.code {
			t.Fatalf("status %d", w.Code)
		}
	}
	if a.saved[testName] == "" {
		t.Fatal("missing verified test model")
	}
}
func TestWindowsDetection(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows only")
	}
	root := t.TempDir()
	t.Setenv("ProgramW6432", root)
	app := filepath.Join(root, "Bambu Studio", "bambu-studio.exe")
	if err := os.MkdirAll(filepath.Dir(app), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(app, []byte("fixture - never executed"), 0600); err != nil {
		t.Fatal(err)
	}
	if device.findStudio() != app {
		t.Fatal("standard Windows install not detected")
	}
}
