package snapshot

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

const transientGitError = "连接中断或远端暂时不可用"

func gitFailureReason(err error) string {
	message := strings.ToLower(err.Error())
	contains := func(parts ...string) bool {
		for _, part := range parts {
			if strings.Contains(message, part) {
				return true
			}
		}
		return false
	}
	switch {
	case contains("超时（", "timed out", "timeout was reached"):
		return "连接超时"
	case contains("host key verification failed", "remote host identification has changed"):
		return "SSH 主机密钥校验失败"
	case contains("could not resolve proxy", "proxy authentication", "connect tunnel failed", "proxy connect aborted", "error: 407"):
		return "代理连接或认证失败"
	case contains("permission denied", "authentication failed", "could not read username", "error: 401", "error: 403"):
		return "认证失败或没有访问权限"
	case contains("repository not found", "error: 404"):
		return "仓库不存在或不可访问"
	case contains("certificate", "cert_e_", "sec_e_untrusted_root"):
		return "TLS 证书校验失败"
	case contains("connection reset", "unexpected disconnect", "early eof", "remote end hung up", "handshake failed", "ssl_connect: ssl_error_syscall", "http/2 stream", "error: 502", "error: 503", "error: 504"):
		return transientGitError
	case contains("could not resolve host", "could not resolve hostname"):
		return "域名解析失败"
	case contains("failed to connect", "connection refused"):
		return "无法建立连接"
	default:
		return "Git 访问失败，请检查远端配置和访问权限"
	}
}

func transientGitFailure(err error) bool {
	return gitFailureReason(err) == transientGitError
}

func (s *Service) TestGitConnection(repoID string, request Request) (string, error) {
	entry, err := s.resolveRepoEntry(repoID, request)
	if err != nil {
		return "", err
	}
	executor := s.gitExecutor(request)
	branch, err := executor.runGit(entry.repoPath, []string{"branch", "--show-current"})
	if err != nil {
		return "", errors.New("无法读取当前分支")
	}
	remote := ""
	if branch != "" {
		remote, err = executor.runGitAllowingExitCodeOne(entry.repoPath, []string{"config", "--get", "branch." + branch + ".remote"})
		if err != nil {
			return "", errors.New("无法读取分支的远端配置")
		}
	}
	if remote == "" {
		remote = "origin"
	}
	address, err := executor.runGit(entry.repoPath, []string{"remote", "get-url", "--", remote})
	if err != nil {
		return "", errors.New("无法读取上游远端，请检查分支跟踪配置或 origin")
	}
	transport := gitTransport(address)
	if transport == "" {
		return "", errors.New("连接测试仅支持 HTTP、HTTPS 和 SSH 远端")
	}
	spec := gitCommandSpec{executable: "git", repoPath: entry.repoPath, args: []string{"ls-remote", "--", remote, "HEAD"}}
	var proxyRequest bool
	if transport == "HTTP" || transport == "HTTPS" {
		spec.probeHTTP = &proxyRequest
	}
	start := time.Now()
	_, err = executor.runCommand(spec)
	elapsed := time.Since(start).Milliseconds()
	if proxyRequest {
		transport += " · 检测到 HTTP 代理请求"
	} else if spec.probeHTTP != nil {
		transport += " · 未检测到 HTTP 代理请求"
	}
	// 原始 Git 错误可能包含带身份信息的远端地址。
	if err != nil {
		return "", fmt.Errorf("%s · %d ms · %s", transport, elapsed, gitFailureReason(err))
	}
	return fmt.Sprintf("%s · %d ms · 远端读取成功", transport, elapsed), nil
}

func gitTransport(address string) string {
	scheme, _, explicit := strings.Cut(address, "://")
	if explicit {
		switch strings.ToLower(scheme) {
		case "http", "https":
			return strings.ToUpper(scheme)
		case "ssh", "git+ssh", "ssh+git":
			return "SSH（使用 SSH 配置）"
		}
	} else if host, _, ok := strings.Cut(address, ":"); ok && len(host) > 1 && !strings.ContainsAny(host, `/\`) {
		return "SSH（使用 SSH 配置）"
	}
	return ""
}
