// Package diagnostics 提供桌面应用的本机按需 Go 运行时采样。
package diagnostics

import (
	"errors"
	"log"
	"net"
	"net/http"
	"net/http/pprof"
	"time"
)

const cpuProfileSeconds = "5"

type Server struct {
	http *http.Server
	URL  string
}

func (s *Server) Close() error { return s.http.Close() }

func Start() (*Server, error) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	host := listener.Addr().String()
	s := &Server{http: &http.Server{
		Handler:           handler(host),
		ReadHeaderTimeout: 3 * time.Second,
		WriteTimeout:      20 * time.Second,
		IdleTimeout:       5 * time.Second,
	}, URL: "http://" + host}
	go func() {
		if err := s.http.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("本机诊断入口停止服务：%v", err)
		}
	}()
	return s, nil
}

func handler(host string) http.Handler {
	var sampling = make(chan struct{}, 1)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Rule: 明确的本机地址，不接受浏览器网页跨站发起的采样或地址重绑定。
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if r.Host != host || r.Header.Get("Origin") != "" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			http.Error(w, "仅支持直接在本机查询", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			http.Error(w, "仅支持 GET", http.StatusMethodNotAllowed)
			return
		}
		// Rule: 不透传 pprof 的 seconds、gc 等开关，避免长时间采样或主动 GC。
		if r.URL.RawQuery != "" {
			http.Error(w, "不支持查询参数", http.StatusBadRequest)
			return
		}
		switch r.URL.Path {
		case "/debug/pprof/goroutine":
			r.URL.RawQuery = "debug=2"
			pprof.Handler("goroutine").ServeHTTP(w, r)
		case "/debug/pprof/heap":
			pprof.Handler("heap").ServeHTTP(w, r)
		case "/debug/pprof/profile":
			select {
			case sampling <- struct{}{}:
				defer func() { <-sampling }()
			default:
				http.Error(w, "CPU 采样已经在进行", http.StatusTooManyRequests)
				return
			}
			r.URL.RawQuery = "seconds=" + cpuProfileSeconds
			pprof.Profile(w, r)
		default:
			http.NotFound(w, r)
		}
	})
}
