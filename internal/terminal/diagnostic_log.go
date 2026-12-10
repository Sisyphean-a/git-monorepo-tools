package terminal

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const diagnosticMaxBytes int64 = 4 * 1024 * 1024
const diagnosticBackups = 2

// DiagnosticRetention 只保存判定标记和长度，不接收输入、剪贴板或输出正文。
type DiagnosticRetention struct {
	Active                   bool  `json:"active"`
	Independent              bool  `json:"independent"`
	CloseRequested           bool  `json:"closeRequested"`
	CloseStarted             bool  `json:"closeStarted"`
	RetainedByWorkspace      *bool `json:"retainedByWorkspace"`
	PublishedHasContent      bool  `json:"publishedHasContent"`
	HasContent               bool  `json:"hasContent"`
	DraftLength              int   `json:"draftLength"`
	SubmittedCommand         bool  `json:"submittedCommand"`
	UncertainLine            bool  `json:"uncertainLine"`
	PendingInputs            int   `json:"pendingInputs"`
	Composing                bool  `json:"composing"`
	PendingCompositionLength int   `json:"pendingCompositionLength"`
}

type FrontendDiagnostic struct {
	Event        string               `json:"event"`
	RepoID       string               `json:"repoId,omitempty"`
	SessionID    string               `json:"sessionId,omitempty"`
	ObservedAt   int64                `json:"observedAt,omitempty"`
	Sequence     int64                `json:"sequence,omitempty"`
	State        string               `json:"state,omitempty"`
	CloseSession *bool                `json:"closeSession,omitempty"`
	Independent  *bool                `json:"independent,omitempty"`
	Retention    *DiagnosticRetention `json:"retention,omitempty"`
}

// Validate 限制自由文本入口，异常详情只允许后端生命周期产生。
func (d FrontendDiagnostic) Validate() error {
	switch d.Event {
	case "view.enter", "view.leave", "content.changed", "clear.request", "clear.complete", "clear.failure",
		"surface.close.request", "surface.close.complete", "surface.close.failure",
		"session.start.request", "session.start.failure", "session.register", "session.exit",
		"session.restart.request", "session.restart.failure", "session.close.request", "session.close.complete", "session.close.failure",
		"session.release.request", "session.release.complete", "session.release.failure", "workspace.dispose":
	default:
		return errors.New("未知终端诊断事件")
	}
	switch d.State {
	case "", "idle", "starting", "running", "active", "exited", "failed":
	default:
		return errors.New("未知终端诊断状态")
	}
	if d.ObservedAt <= 0 || d.Sequence <= 0 {
		return errors.New("终端诊断缺少观测时间或序号")
	}
	return nil
}

type DiagnosticEvent struct {
	FrontendDiagnostic
	LocalDiagnosticURL string `json:"localDiagnosticUrl,omitempty"`
	RelatedSessionID   string `json:"relatedSessionId,omitempty"`
	Error              string `json:"error,omitempty"`
	ExitCode           *int   `json:"exitCode,omitempty"`
}

type DiagnosticSink func(DiagnosticEvent)

type DiagnosticLog struct {
	mu       sync.Mutex
	path     string
	maxBytes int64
}

func NewDiagnosticLog(directory string) *DiagnosticLog {
	return &DiagnosticLog{path: filepath.Join(directory, "terminal.jsonl"), maxBytes: diagnosticMaxBytes}
}

func (l *DiagnosticLog) Path() string { return l.path }

// Write 每条独立关闭文件；只轮转本日志，最多保留当前文件和两份备份。
func (l *DiagnosticLog) Write(source string, event DiagnosticEvent) error {
	line, err := json.Marshal(struct {
		Time   string `json:"time"`
		PID    int    `json:"pid"`
		Source string `json:"source"`
		DiagnosticEvent
	}{time.Now().UTC().Format(time.RFC3339Nano), os.Getpid(), source, event})
	if err != nil {
		return err
	}
	line = append(line, '\n')
	if int64(len(line)) > l.maxBytes {
		return errors.New("单条终端诊断超出日志文件上限")
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(l.path), 0o700); err != nil {
		return err
	}
	info, err := os.Stat(l.path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if info != nil && info.Size()+int64(len(line)) > l.maxBytes {
		if err := l.rotate(); err != nil {
			return fmt.Errorf("轮转终端诊断日志: %w", err)
		}
	}
	file, err := os.OpenFile(l.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(line)
	return errors.Join(writeErr, file.Close())
}

func (l *DiagnosticLog) rotate() error {
	for index := diagnosticBackups; index >= 1; index-- {
		target := fmt.Sprintf("%s.%d", l.path, index)
		if err := os.Remove(target); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		source := l.path
		if index > 1 {
			source = fmt.Sprintf("%s.%d", l.path, index-1)
		}
		if err := os.Rename(source, target); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}
