package main

import (
	"net"
	"strings"
	"sync"
	"time"
)

const bambuService = "urn:bambulab-com:device:3dprinter:1"

type detection struct {
	state     string
	count     int
	reachable bool
}

func model(data []byte) string {
	lines := strings.Split(strings.ToLower(string(data)), "\n")
	first := strings.TrimSpace(lines[0])
	if first != "notify * http/1.1" && !strings.HasPrefix(first, "http/1.1 200") {
		return ""
	}
	kind, m := "", ""
	for _, s := range lines[1:] {
		key, value, ok := strings.Cut(s, ":")
		if !ok {
			continue
		}
		switch strings.TrimSpace(key) {
		case "st", "nt":
			kind = strings.TrimSpace(value)
		case "devmodel.bambu.com":
			m = strings.TrimSpace(value)
		case "nts":
			if strings.TrimSpace(value) == "ssdp:byebye" {
				return ""
			}
		}
	}
	if kind != bambuService || m == "" {
		return ""
	}
	switch m {
	case "n7", "p2s", "bambu lab p2s":
		return "P2S"
	}
	return "other"
}

// Accept only a Bambu announcement from a local subnet. Ignore Location,
// USN and device names. No arbitrary destination, subnet sweep or login.
func fromLAN(ip net.IP, networks []*net.IPNet) bool {
	if ip.To4() == nil || !ip.IsPrivate() {
		return false
	}
	for _, n := range networks {
		if n.Contains(ip) && !ip.Equal(n.IP) {
			return true
		}
	}
	return false
}

func (bambu) discover() detection {
	ifaces, _ := net.Interfaces()
	var networks []*net.IPNet
	var sockets []*net.UDPConn
	var listeners []*net.Interface
	for i := range ifaces {
		it := &ifaces[i]
		if it.Flags&net.FlagUp == 0 || it.Flags&net.FlagMulticast == 0 || it.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 {
			continue
		}
		addrs, _ := it.Addrs()
		for _, addr := range addrs {
			n, ok := addr.(*net.IPNet)
			if ok && n.IP.To4() != nil && n.IP.IsPrivate() {
				listeners = append(listeners, it)
				networks = append(networks, n)
				break
			}
		}
	}
	if len(networks) == 0 {
		return detection{state: "offline"}
	}
	group := net.IPv4(239, 255, 255, 250)
	for _, port := range []int{2021, 1990} {
		addr := &net.UDPAddr{IP: group, Port: port}
		for _, it := range listeners {
			if c, e := net.ListenMulticastUDP("udp4", it, addr); e == nil {
				sockets = append(sockets, c)
			}
		}
		if c, e := net.ListenUDP("udp4", &net.UDPAddr{}); e == nil {
			request := "M-SEARCH * HTTP/1.1\r\nHOST: " + addr.String() + "\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: " + bambuService + "\r\n\r\n"
			if _, e := c.WriteToUDP([]byte(request), addr); e == nil {
				sockets = append(sockets, c)
			} else {
				c.Close()
			}
		}
	}
	if len(sockets) == 0 {
		return detection{state: "blocked"}
	}
	deadline := time.Now().Add(9 * time.Second)
	seen := map[string]bool{}
	other := false
	var mu sync.Mutex
	var workers sync.WaitGroup
	for _, sock := range sockets {
		workers.Add(1)
		go func(c *net.UDPConn) {
			defer workers.Done()
			defer c.Close()
			c.SetReadDeadline(deadline)
			buf := make([]byte, 4096)
			for {
				n, peer, e := c.ReadFromUDP(buf)
				if e != nil {
					return
				}
				if !fromLAN(peer.IP, networks) {
					continue
				}
				kind := model(buf[:n])
				mu.Lock()
				if kind == "other" {
					other = true
				}
				if kind == "P2S" && len(seen) < 16 {
					seen[peer.IP.String()] = true
				}
				mu.Unlock()
			}
		}(sock)
	}
	workers.Wait()
	if len(seen) > 0 {
		r := detection{state: "found", count: len(seen)}
		// A single reachability check on the advertising P2S only. This does
		// not prove authentication or print readiness. Studio handles both.
		if len(seen) == 1 {
			for ip := range seen {
				if c, e := net.DialTimeout("tcp4", net.JoinHostPort(ip, "8883"), 1500*time.Millisecond); e == nil {
					c.Close()
					r.reachable = true
				}
			}
		}
		return r
	}
	if other {
		return detection{state: "other"}
	}
	return detection{state: "absent"}
}
