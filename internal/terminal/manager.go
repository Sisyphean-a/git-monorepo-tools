package terminal

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type Emitter func(name string, payload any)

type terminalHost interface {
	io.ReadWriteCloser
	Kill() error
	Resize(cols, rows int) error
	Wait() (int, error)
	ResourceProcesses() (ProcessIdentity, []ProcessIdentity, error)
}

type Manager struct {
	emit        Emitter
	diagnostics []DiagnosticSink

	mu           sync.RWMutex
	sessionsByID map[string]*terminalSession
}

type terminalSession struct {
	id       string
	repoID   string
	repoPath string
	repoInfo os.FileInfo
	// Rule: 只有固定会话允许按仓库复用。
	isDefault bool
	shell     string
	startedAt int64
	host      terminalHost
	emit      Emitter
	onExit    func(*terminalSession)
	diagnose  DiagnosticSink

	writeMu  sync.Mutex
	waitMu   sync.Mutex
	waitDone chan struct{}

	waitExitCode int
	waitErr      error
	closeOnce    sync.Once
}

func NewManager(emit Emitter, diagnostics ...DiagnosticSink) *Manager {
	return &Manager{
		emit:         emit,
		diagnostics:  diagnostics,
		sessionsByID: map[string]*terminalSession{},
	}
}

func (m *Manager) recordDiagnostic(event DiagnosticEvent) {
	for _, sink := range m.diagnostics {
		sink(event)
	}
}

func (m *Manager) EnsureSession(request TerminalSessionRequest) (info TerminalSessionInfo, resultErr error) {
	m.recordDiagnostic(DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: "ensure.request", RepoID: request.RepoID}})
	defer func() { m.recordOperation("ensure.complete", request.RepoID, info.SessionID, "", resultErr) }()
	repoPath, repoInfo, err := validateTerminalRepoPath(request.RepoPath)
	if err != nil {
		return TerminalSessionInfo{}, err
	}

	cols, rows := normalizeTerminalSize(request.Cols, request.Rows)
	repoID := strings.TrimSpace(request.RepoID)

	m.mu.Lock()
	existing := m.sessionForRepoLocked(repoPath, repoInfo)
	if existing != nil {
		m.mu.Unlock()
		_ = existing.Resize(cols, rows)
		existing.recordDiagnostic("session.reused", nil, nil)
		return existing.info(), nil
	}

	session, err := m.newSessionLocked(repoID, repoPath, repoInfo, cols, rows, true)
	if err != nil {
		m.mu.Unlock()
		return TerminalSessionInfo{}, err
	}

	m.sessionsByID[session.id] = session
	m.mu.Unlock()

	session.start()
	return session.info(), nil
}

// CreateSession 始终创建独立 Shell，不复用固定会话。
func (m *Manager) CreateSession(request TerminalSessionRequest) (info TerminalSessionInfo, resultErr error) {
	m.recordDiagnostic(DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: "create.request", RepoID: request.RepoID}})
	defer func() { m.recordOperation("create.complete", request.RepoID, info.SessionID, "", resultErr) }()
	repoPath, repoInfo, err := validateTerminalRepoPath(request.RepoPath)
	if err != nil {
		return TerminalSessionInfo{}, err
	}

	cols, rows := normalizeTerminalSize(request.Cols, request.Rows)

	m.mu.Lock()
	session, err := m.newSessionLocked(strings.TrimSpace(request.RepoID), repoPath, repoInfo, cols, rows, false)
	if err != nil {
		m.mu.Unlock()
		return TerminalSessionInfo{}, err
	}
	m.sessionsByID[session.id] = session
	m.mu.Unlock()

	session.start()
	return session.info(), nil
}

func (m *Manager) RestartSession(sessionID string, cols, rows int) (info TerminalSessionInfo, resultErr error) {
	m.recordDiagnostic(DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: "restart.request", SessionID: sessionID}})
	defer func() { m.recordOperation("restart.complete", info.RepoID, info.SessionID, sessionID, resultErr) }()
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return TerminalSessionInfo{}, errors.New("缺少终端会话 ID")
	}

	cols, rows = normalizeTerminalSize(cols, rows)

	m.mu.Lock()
	existing := m.sessionsByID[sessionID]
	if existing == nil {
		m.mu.Unlock()
		return TerminalSessionInfo{}, errors.New("终端会话不存在")
	}

	replacement, err := m.newSessionLocked(existing.repoID, existing.repoPath, existing.repoInfo, cols, rows, existing.isDefault)
	if err != nil {
		m.mu.Unlock()
		return TerminalSessionInfo{}, err
	}

	m.sessionsByID[replacement.id] = replacement
	delete(m.sessionsByID, existing.id)
	m.mu.Unlock()

	existing.Stop()
	replacement.start()
	return replacement.info(), nil
}

func (m *Manager) CloseSession(sessionID string) (resultErr error) {
	m.recordDiagnostic(DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: "close.request", SessionID: sessionID}})
	defer func() { m.recordOperation("close.complete", "", sessionID, "", resultErr) }()
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return errors.New("缺少终端会话 ID")
	}

	m.mu.Lock()
	session := m.sessionsByID[sessionID]
	if session != nil {
		delete(m.sessionsByID, sessionID)
	}
	m.mu.Unlock()
	if session == nil {
		return errors.New("终端会话不存在")
	}

	session.recordDiagnostic("session.detached", nil, nil)
	session.Stop()
	return nil
}

func (m *Manager) recordOperation(event, repoID, sessionID, relatedID string, err error) {
	record := DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: event, RepoID: repoID, SessionID: sessionID}, RelatedSessionID: relatedID}
	if err != nil {
		record.Error = err.Error()
	}
	m.recordDiagnostic(record)
}

func (m *Manager) WriteInput(sessionID, data string) error {
	session, err := m.sessionByID(sessionID)
	if err != nil {
		return err
	}
	return session.WriteInput(data)
}

func (m *Manager) Resize(sessionID string, cols, rows int) error {
	session, err := m.sessionByID(sessionID)
	if err != nil {
		return err
	}
	return session.Resize(cols, rows)
}

func (m *Manager) CloseAll() {
	m.mu.RLock()
	sessions := make([]*terminalSession, 0, len(m.sessionsByID))
	for _, session := range m.sessionsByID {
		sessions = append(sessions, session)
	}
	m.mu.RUnlock()

	for _, session := range sessions {
		session.Stop()
	}
}

func (m *Manager) sessionByID(sessionID string) (*terminalSession, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return nil, errors.New("缺少终端会话 ID")
	}

	m.mu.RLock()
	session := m.sessionsByID[sessionID]
	m.mu.RUnlock()
	if session == nil {
		return nil, errors.New("终端会话不存在")
	}
	return session, nil
}

func (m *Manager) handleExit(session *terminalSession) {
	m.mu.Lock()
	delete(m.sessionsByID, session.id)
	m.mu.Unlock()
}

func (m *Manager) sessionForRepoLocked(repoPath string, repoInfo os.FileInfo) *terminalSession {
	for _, session := range m.sessionsByID {
		if session.isDefault && sameTerminalRepo(session.repoPath, session.repoInfo, repoPath, repoInfo) {
			return session
		}
	}
	return nil
}

func (m *Manager) newSessionLocked(
	repoID string,
	repoPath string,
	repoInfo os.FileInfo,
	cols int,
	rows int,
	isDefault bool,
) (*terminalSession, error) {
	host, shell, err := newTerminalHost(repoPath, cols, rows)
	if err != nil {
		return nil, err
	}

	session := &terminalSession{
		id:        fmt.Sprintf("term-%d", time.Now().UnixNano()),
		repoID:    repoID,
		repoPath:  repoPath,
		repoInfo:  repoInfo,
		isDefault: isDefault,
		shell:     shell,
		startedAt: time.Now().UnixMilli(),
		host:      host,
		emit:      m.emit,
		waitDone:  make(chan struct{}),
	}
	session.onExit = m.handleExit
	session.diagnose = m.recordDiagnostic
	return session, nil
}

func (s *terminalSession) info() TerminalSessionInfo {
	return TerminalSessionInfo{
		SessionID: s.id,
		RepoID:    s.repoID,
		RepoPath:  s.repoPath,
		Shell:     s.shell,
		StartedAt: s.startedAt,
	}
}

func (s *terminalSession) start() {
	go s.waitForExit()
	go s.streamOutput()
}

func (s *terminalSession) recordDiagnostic(event string, err error, exitCode *int) {
	if s.diagnose == nil {
		return
	}
	record := DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: event, RepoID: s.repoID, SessionID: s.id}, ExitCode: exitCode}
	if err != nil {
		record.Error = err.Error()
	}
	s.diagnose(record)
}

func (s *terminalSession) Stop() {
	s.recordDiagnostic("stop.request", nil, nil)
	s.recordDiagnostic("stop.kill.complete", s.host.Kill(), nil)
	s.recordDiagnostic("stop.close.complete", s.host.Close(), nil)
}

func (s *terminalSession) WriteInput(data string) error {
	if data == "" {
		return nil
	}
	select {
	case <-s.waitDone:
		return errors.New("终端会话已结束")
	default:
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err := s.host.Write([]byte(data))
	return err
}

func (s *terminalSession) Resize(cols, rows int) error {
	select {
	case <-s.waitDone:
		return nil
	default:
	}
	cols, rows = normalizeTerminalSize(cols, rows)
	return s.host.Resize(cols, rows)
}

func (s *terminalSession) streamOutput() {
	buffer := make([]byte, 32*1024)
	outputs := newTerminalOutputBatcher(s.id, s.emit)

	for {
		readBytes, err := s.host.Read(buffer)
		if readBytes > 0 {
			outputs.Add(string(buffer[:readBytes]))
		}
		if errors.Is(err, io.EOF) {
			s.recordDiagnostic("output.read.complete", nil, nil)
			break
		}
		if err != nil {
			s.recordDiagnostic("output.read.complete", err, nil)
			break
		}
	}

	<-s.waitDone
	outputs.Close()
	s.finish()
}

func (s *terminalSession) waitForExit() {
	exitCode, err := s.host.Wait()
	s.waitMu.Lock()
	s.waitExitCode = exitCode
	s.waitErr = err
	s.waitMu.Unlock()
	s.recordDiagnostic("process.wait.complete", err, &exitCode)
	close(s.waitDone)
}

func (s *terminalSession) finish() {
	s.closeOnce.Do(func() {
		s.recordDiagnostic("finish.close.complete", s.host.Close(), nil)
		exitCode, waitErr := s.waitResult()
		if waitErr != nil && exitCode == 0 {
			exitCode = -1
		}
		s.emit(terminalExitEventName, terminalExitEvent{
			SessionID: s.id,
			ExitCode:  exitCode,
		})
		s.recordDiagnostic("exit.emitted", waitErr, &exitCode)
		if s.onExit != nil {
			s.onExit(s)
		}
	})
}

func (s *terminalSession) waitResult() (int, error) {
	s.waitMu.Lock()
	defer s.waitMu.Unlock()
	return s.waitExitCode, s.waitErr
}

func validateTerminalRepoPath(repoPath string) (string, os.FileInfo, error) {
	trimmed := strings.TrimSpace(repoPath)
	if trimmed == "" {
		return "", nil, errors.New("缺少仓库路径")
	}

	absolute, err := filepath.Abs(trimmed)
	if err != nil {
		return "", nil, err
	}
	info, err := os.Stat(absolute)
	if err != nil {
		return "", nil, err
	}
	if !info.IsDir() {
		return "", nil, errors.New("终端目标不是目录")
	}
	return absolute, info, nil
}
