package terminal

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestDiagnosticLogPersistsAndBoundsRotation(t *testing.T) {
	directory := t.TempDir()
	unrelated := filepath.Join(directory, "keep.txt")
	if err := os.WriteFile(unrelated, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	logger := NewDiagnosticLog(directory)
	logger.maxBytes = 512
	for index := 0; index < 40; index++ {
		if index == 20 {
			logger = NewDiagnosticLog(directory)
			logger.maxBytes = 512
		}
		if err := logger.Write("backend", DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: fmt.Sprintf("event-%d", index)}}); err != nil {
			t.Fatal(err)
		}
	}
	for index := 0; index <= diagnosticBackups; index++ {
		path := logger.Path()
		if index > 0 {
			path = fmt.Sprintf("%s.%d", path, index)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if int64(len(data)) > logger.maxBytes {
			t.Fatalf("日志超出轮转上限：%s, %d", path, len(data))
		}
		for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
			if !json.Valid([]byte(line)) {
				t.Fatalf("日志记录不完整：%s", line)
			}
		}
		if index == 0 && !strings.Contains(string(data), "event-39") {
			t.Fatal("最新记录未保留")
		}
	}
	entries, err := os.ReadDir(directory)
	if err != nil || len(entries) != diagnosticBackups+2 {
		t.Fatalf("存在无界日志文件：%v, %v", entries, err)
	}
	if data, err := os.ReadFile(unrelated); err != nil || string(data) != "keep" {
		t.Fatalf("轮转修改了无关文件：%q, %v", data, err)
	}
}

func TestDiagnosticLogConcurrentRecordsAreComplete(t *testing.T) {
	logger := NewDiagnosticLog(t.TempDir())
	var workers sync.WaitGroup
	for index := 0; index < 40; index++ {
		workers.Go(func() {
			if err := logger.Write("backend", DiagnosticEvent{FrontendDiagnostic: FrontendDiagnostic{Event: "test"}}); err != nil {
				t.Error(err)
			}
		})
	}
	workers.Wait()
	file, err := os.Open(logger.Path())
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	count := 0
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		if !json.Valid(scanner.Bytes()) {
			t.Fatalf("并发日志损坏：%s", scanner.Bytes())
		}
		count++
	}
	if scanner.Err() != nil || count != 40 {
		t.Fatalf("日志记录丢失：count=%d, err=%v", count, scanner.Err())
	}
}

func TestDiagnosticLogReportsWriteAndRotationFailures(t *testing.T) {
	filePath := filepath.Join(t.TempDir(), "not-a-directory")
	if err := os.WriteFile(filePath, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := NewDiagnosticLog(filePath).Write("backend", DiagnosticEvent{}); err == nil {
		t.Fatal("目录不可写被伪装为成功")
	}
	logger := NewDiagnosticLog(t.TempDir())
	logger.maxBytes = 128
	if err := logger.Write("backend", DiagnosticEvent{Error: strings.Repeat("x", 256)}); err == nil {
		t.Fatal("超大记录未显式失败")
	}
	if err := os.WriteFile(logger.Path(), []byte(strings.Repeat("x", 128)), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(logger.Path()+".2/occupied", 0o700); err != nil {
		t.Fatal(err)
	}
	if err := logger.Write("backend", DiagnosticEvent{}); err == nil {
		t.Fatal("轮转失败被伪装为成功")
	}
}

type diagnosticStopFailureHost struct{ *scriptedTerminalHost }

func (*diagnosticStopFailureHost) Kill() error  { return errors.New("kill denied") }
func (*diagnosticStopFailureHost) Close() error { return errors.New("close denied") }

func TestManagerDiagnosticsPreserveNativeStopFailures(t *testing.T) {
	logger := NewDiagnosticLog(t.TempDir())
	manager := NewManager(nil, func(event DiagnosticEvent) {
		if err := logger.Write("backend", event); err != nil {
			t.Error(err)
		}
	})
	session := &terminalSession{id: "failed-session", repoID: "repo-a", host: &diagnosticStopFailureHost{newScriptedTerminalHost("")}, diagnose: manager.recordDiagnostic}
	manager.sessionsByID[session.id] = session
	if err := manager.CloseSession(session.id); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(logger.Path())
	if err != nil {
		t.Fatal(err)
	}
	failures := map[string]string{}
	for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		var event DiagnosticEvent
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatal(err)
		}
		if event.Error != "" {
			if event.SessionID != session.id {
				t.Fatalf("错误丢失会话身份：%+v", event)
			}
			failures[event.Event] = event.Error
		}
	}
	if failures["stop.kill.complete"] != "kill denied" || failures["stop.close.complete"] != "close denied" {
		t.Fatalf("原生终止错误未落盘：%v", failures)
	}
	if err := manager.CloseSession("unknown-session"); err == nil {
		t.Fatal("未知会话关闭没有保留原始错误")
	}
}

func TestFrontendDiagnosticWhitelistsMetadata(t *testing.T) {
	var event FrontendDiagnostic
	payload := `{"event":"view.leave","repoId":"repo-a","sessionId":"term-a","observedAt":1,"sequence":1,"state":"running","input":"PRIVATE_INPUT","output":"PRIVATE_OUTPUT","command":"PRIVATE_COMMAND","error":"PRIVATE_ERROR","retention":{"hasContent":true,"draftLength":3,"draft":"PRIVATE_DRAFT"}}`
	if err := json.Unmarshal([]byte(payload), &event); err != nil {
		t.Fatal(err)
	}
	if err := event.Validate(); err != nil {
		t.Fatal(err)
	}
	logger := NewDiagnosticLog(t.TempDir())
	if err := logger.Write("frontend", DiagnosticEvent{FrontendDiagnostic: event}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(logger.Path())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "PRIVATE_") || !strings.Contains(string(data), `"draftLength":3`) {
		t.Fatalf("诊断字段白名单失效：%s", data)
	}
	event.Event = "PRIVATE_EVENT"
	if event.Validate() == nil {
		t.Fatal("任意事件正文未被拒绝")
	}
	event.Event = "view.leave"
	event.State = "PRIVATE_STATE"
	if event.Validate() == nil {
		t.Fatal("任意状态正文未被拒绝")
	}
}
