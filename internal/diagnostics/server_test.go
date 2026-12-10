package diagnostics

import (
	"compress/gzip"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestRuntimeDiagnosticsOnLoopback(t *testing.T) {
	s, err := Start()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	addr, err := url.Parse(s.URL)
	if err != nil || addr.Hostname() != "127.0.0.1" {
		t.Fatalf("诊断未限定 IPv4 loopback: %q, %v", s.URL, err)
	}
	client := &http.Client{Timeout: 10 * time.Second}
	for _, candidate := range []struct{ path, marker string }{
		{"goroutine", "TestRuntimeDiagnosticsOnLoopback"},
		{"heap", "inuse_space"},
		{"profile", "cpu"},
	} {
		t.Run(candidate.path, func(t *testing.T) {
			resp, err := client.Get(s.URL + "/debug/pprof/" + candidate.path)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK || resp.Header.Get("Cache-Control") != "no-store" {
				t.Fatalf("响应不符合预期: %s, %v", resp.Status, resp.Header)
			}
			var body io.Reader = resp.Body
			if candidate.path != "goroutine" {
				profile, err := gzip.NewReader(resp.Body)
				if err != nil {
					t.Fatal(err)
				}
				defer profile.Close()
				body = profile
			}
			data, err := io.ReadAll(body)
			if err != nil || !strings.Contains(string(data), candidate.marker) {
				t.Fatalf("未返回真实 %s 采样: %d bytes, %v", candidate.path, len(data), err)
			}
		})
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	conn, err := net.DialTimeout("tcp4", addr.Host, time.Second)
	if err == nil {
		conn.Close()
		t.Fatal("诊断入口退出后仍接受连接")
	}
}

func TestRuntimeDiagnosticsRejectsUnintendedRequests(t *testing.T) {
	const host = "127.0.0.1:12345"
	serve := handler(host)
	for _, c := range []struct {
		name, method, path, host, origin, fetchSite string
		status                                      int
	}{
		{"其他主机名", "GET", "goroutine", "example.com:12345", "", "", 403},
		{"跨源", "GET", "goroutine", host, "https://example.com", "", 403},
		{"跨站导航", "GET", "goroutine", host, "", "cross-site", 403},
		{"写请求", "POST", "goroutine", host, "", "", 405},
		{"强制 GC", "GET", "heap?gc=1", host, "", "", 400},
		{"过长 CPU 采样", "GET", "profile?seconds=600", host, "", "", 400},
		{"命令行读取", "GET", "cmdline", host, "", "", 404},
		{"任意命令", "GET", "exec", host, "", "", 404},
	} {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest(c.method, "http://"+c.host+"/debug/pprof/"+c.path, nil)
			req.Header.Set("Origin", c.origin)
			req.Header.Set("Sec-Fetch-Site", c.fetchSite)
			recorder := httptest.NewRecorder()
			serve.ServeHTTP(recorder, req)
			if recorder.Code != c.status {
				t.Fatalf("状态=%d，期望 %d", recorder.Code, c.status)
			}
		})
	}
}
