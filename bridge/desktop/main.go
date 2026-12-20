// Partloom's local adapter has no service install, shell, credentials or
// remote control API. Closing its dashboard stops the heartbeat and process.
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed assets
var bundle embed.FS

const maxFile = 16 << 20

var jobName = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")
var testName = "Partloom-20x3-hole5"
var bad = errors.New("invalid file")

func validate(b []byte, sum string) error {
	if len(b) < 284 || len(b) > maxFile || int(binary.LittleEndian.Uint32(b[80:]))*50+84 != len(b) || digest(b) != sum {
		return bad
	}
	for off := 84; off < len(b); off += 50 {
		for i := off; i < off+48; i += 4 {
			v := float64(math.Float32frombits(binary.LittleEndian.Uint32(b[i:])))
			if math.IsNaN(v) || math.Abs(v) > 1e6 {
				return bad
			}
		}
	}
	return nil
}
func digest(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }

func readModel(path, sum string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxFile {
		return nil, bad
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return data, validate(data, sum)
}

func save(dir, id, sum string, b []byte) error {
	if (id != testName && !jobName.MatchString(id)) || validate(b, sum) != nil {
		return bad
	}
	path := filepath.Join(dir, id+".stl")
	f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if e == nil {
		_, e = f.Write(b)
		ce := f.Close()
		if e != nil || ce != nil {
			os.Remove(path)
			return bad
		}
	} else if !os.IsExist(e) {
		return e
	}
	_, err := readModel(path, sum)
	return err
}

func launch(exe string, args ...string) error {
	c := exec.Command(exe, args...)
	if err := c.Start(); err != nil {
		return err
	}
	go c.Wait()
	return nil
}
func openURL(s string) error {
	switch runtime.GOOS {
	case "darwin":
		return launch("/usr/bin/open", s)
	case "windows":
		return launch(filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", s)
	default:
		return launch("/usr/bin/xdg-open", s)
	}
}
func reveal(dir string) error {
	if runtime.GOOS == "windows" {
		return launch(filepath.Join(os.Getenv("SystemRoot"), "explorer.exe"), dir)
	}
	return openURL(dir)
}

type app struct {
	mu                   sync.Mutex
	origin, token, inbox string
	last                 time.Time
	done                 chan struct{}
	saved                map[string]string
}

func (a *app) api(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" || r.Header.Get("Origin") != a.origin || r.Header.Get("X-Session") != a.token {
		http.Error(w, "Session required", 403)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	out := map[string]any{"ok": true}
	a.mu.Lock()
	a.last = time.Now()
	a.mu.Unlock()
	write := func(err string) { out["error"] = err; out["ok"] = err == ""; json.NewEncoder(w).Encode(out) }
	switch r.URL.Path {
	case "/local/status":
		out["os"] = runtime.GOOS
		out["studio"] = device.findStudio() != ""
		out["inbox"] = a.inbox != ""
	case "/local/search":
		result := device.discover()
		out["scan"] = result.state
		out["count"] = result.count
		out["reachable"] = result.reachable
	case "/local/test", "/local/receive":
		if a.inbox == "" {
			write("storage")
			return
		}
		id, sum := r.Header.Get("X-Job"), r.Header.Get("X-Digest")
		var data []byte
		var err error
		if r.URL.Path == "/local/test" {
			id = testName
			data, err = bundle.ReadFile("assets/test.stl")
			sum = digest(data)
		} else {
			if !jobName.MatchString(id) {
				write("file")
				return
			}
			data, err = io.ReadAll(http.MaxBytesReader(w, r.Body, maxFile))
		}
		if err != nil || save(a.inbox, id, sum, data) != nil {
			write("file")
			return
		}
		a.mu.Lock()
		a.saved[id] = sum
		a.mu.Unlock()
		out["sha"] = sum
	case "/local/open":
		id := r.Header.Get("X-Job")
		path := ""
		if id != "" {
			a.mu.Lock()
			sum := a.saved[id]
			a.mu.Unlock()
			if sum == "" {
				write("file")
				return
			}
			path = filepath.Join(a.inbox, id+".stl")
			if _, e := readModel(path, sum); e != nil {
				write("file")
				return
			}
		}
		if err := device.open(path); err != nil {
			write("open")
			return
		}
	case "/local/inbox":
		if a.inbox == "" || reveal(a.inbox) != nil {
			write("storage")
			return
		}
	case "/local/stop":
		select {
		case a.done <- struct{}{}:
		default:
		}
	default:
		http.NotFound(w, r)
		return
	}
	write("")
}
func (a *app) handler() http.Handler {
	assets, _ := fs.Sub(bundle, "assets")
	static := http.FileServer(http.FS(assets))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if "http://"+r.Host != a.origin {
			http.Error(w, "Bad host", 403)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' wss: https:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; object-src 'none'")
		if strings.HasPrefix(r.URL.Path, "/local/") {
			a.api(w, r)
			return
		}
		if r.Method != "GET" || r.URL.Path != "/" && strings.HasSuffix(r.URL.Path, "/") {
			http.NotFound(w, r)
			return
		}
		if strings.HasSuffix(r.URL.Path, ".wasm") {
			w.Header().Set("Content-Type", "application/wasm")
		}
		if strings.HasSuffix(r.URL.Path, ".js") {
			w.Header().Set("Content-Type", "text/javascript")
		}
		static.ServeHTTP(w, r)
	})
}

func main() {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	key := make([]byte, 32)
	rand.Read(key)
	a := &app{origin: "http://" + l.Addr().String(), token: hex.EncodeToString(key), last: time.Now(), done: make(chan struct{}, 1), saved: make(map[string]string)}
	if home, err := documents(); err == nil {
		dir := filepath.Join(home, "Partloom", "Inbox")
		if os.MkdirAll(dir, 0700) == nil {
			if f, e := os.CreateTemp(dir, ".check-*"); e == nil {
				f.Close()
				os.Remove(f.Name())
				a.inbox = dir
			}
		}
	}
	server := http.Server{Handler: a.handler(), ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 40 * time.Second, WriteTimeout: 40 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 4096}
	go server.Serve(l)
	url := a.origin + "/#" + a.token
	if len(os.Args) > 1 && os.Args[1] == "--headless" {
		fmt.Println(url)
	} else if openURL(url) != nil {
		log.Fatal("Could not launch the browser")
	}
	timeout := time.NewTicker(5 * time.Second)
	for {
		select {
		case <-timeout.C:
			a.mu.Lock()
			idle := time.Since(a.last)
			a.mu.Unlock()
			if idle > 100*time.Second {
				return
			}
		case <-a.done:
			time.Sleep(200 * time.Millisecond)
			return
		}
	}
}
