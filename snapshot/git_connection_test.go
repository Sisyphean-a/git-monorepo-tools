package snapshot

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
)

func TestGitConnectionProxyModes(t *testing.T) {
	var proxied, direct atomic.Int32
	server := func(hits *atomic.Int32) *httptest.Server {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			http.Error(w, "test", http.StatusForbidden)
		}))
		t.Cleanup(s.Close)
		return s
	}
	origin, proxy := server(&direct), server(&proxied)
	address, _ := url.Parse(proxy.URL)
	port, _ := strconv.Atoi(address.Port())
	t.Setenv("NO_PROXY", "")
	t.Setenv("no_proxy", "")
	path := filepath.Join(t.TempDir(), "repo")
	initTestRepo(t, path)
	for _, args := range [][]string{{"remote", "add", "origin", origin.URL + "/private.git"}, {"config", "http.proxy", proxy.URL}} {
		if _, err := runGitStrict(path, args); err != nil {
			t.Fatal(err)
		}
	}
	service := NewService(path)
	check := func(settings GitProxySettings, wantProxy bool) {
		t.Helper()
		direct.Store(0)
		proxied.Store(0)
		_, err := service.TestGitConnection(repoIDForPath(path), Request{RepoPath: path, RepoCategory: "测试", Proxy: settings})
		if err == nil || !strings.Contains(err.Error(), "HTTP ·") || strings.Contains(err.Error(), "private.git") {
			t.Fatalf("unexpected connection error: %v", err)
		}
		if strings.Contains(err.Error(), " · 检测到 HTTP 代理请求") != wantProxy {
			t.Fatalf("wrong proxy report: %v", err)
		}
		if (proxied.Load() > 0) != wantProxy || (direct.Load() > 0) == wantProxy {
			t.Fatalf("proxied=%d direct=%d", proxied.Load(), direct.Load())
		}
	}
	check(GitProxySettings{}, true)
	check(GitProxySettings{Direct: true}, false)
	if _, err := runGitStrict(path, []string{"config", "http.proxy", ""}); err != nil {
		t.Fatal(err)
	}
	check(GitProxySettings{Enabled: true, Host: address.Hostname(), Port: port}, true)
}

func TestGitTransportRecognizesSSH(t *testing.T) {
	for _, address := range []string{"git@example.com:team/repo.git", "ssh://git@example.com:2222/team/repo", "work:project"} {
		if !strings.HasPrefix(gitTransport(address), "SSH") {
			t.Errorf("expected SSH for %s", address)
		}
	}
	if gitTransport(`C:\local\repo`) != "" {
		t.Error("local path must not be treated as SSH")
	}
}
