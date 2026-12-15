package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-monorepo-tools/internal/terminal"
	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestAppPersistsFrontendAndBackendDiagnosticsInSameLog(t *testing.T) {
	app := newApp(&lifecycleWorkspace{}, nil)
	app.terminalLog = terminal.NewDiagnosticLog(t.TempDir())
	if err := app.ServiceStartup(context.Background(), application.ServiceOptions{}); err != nil {
		t.Fatal(err)
	}
	event := terminal.FrontendDiagnostic{Event: "view.leave", RepoID: "repo-a", SessionID: "term-a", ObservedAt: 1, Sequence: 1, Retention: &terminal.DiagnosticRetention{HasContent: true, PendingInputs: 1}}
	err := app.RecordTerminalDiagnostic(event)
	app.ServiceShutdown()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(app.terminalLog.Path())
	if err != nil {
		t.Fatal(err)
	}
	var events []string
	for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		var record struct {
			Source string `json:"source"`
			terminal.DiagnosticEvent
		}
		if err := json.Unmarshal([]byte(line), &record); err != nil {
			t.Fatal(err)
		}
		events = append(events, record.Source+":"+record.Event)
		if record.Event == "view.leave" && (record.Retention == nil || record.Retention.PendingInputs != 1 || record.SessionID != "term-a") {
			t.Fatalf("现场保留判定丢失：%+v", record)
		}
	}
	if strings.Join(events, ",") != "backend:app.start,frontend:view.leave,backend:app.stop" {
		t.Fatalf("前后端诊断未归入同一运行日志：%v", events)
	}
}

func TestAppDiagnosticBindingRejectsInvalidEventsAndReportsIOFailure(t *testing.T) {
	app := newApp(&lifecycleWorkspace{}, nil)
	event := terminal.FrontendDiagnostic{Event: "view.leave", ObservedAt: 1, Sequence: 1}
	if app.RecordTerminalDiagnostic(event) == nil {
		t.Fatal("缺失日志存储未显式失败")
	}
	path := filepath.Join(t.TempDir(), "blocked")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	app.terminalLog = terminal.NewDiagnosticLog(path)
	if app.RecordTerminalDiagnostic(event) == nil {
		t.Fatal("磁盘写入错误未传给前端")
	}
	event.Event = "private arbitrary text"
	if app.RecordTerminalDiagnostic(event) == nil {
		t.Fatal("非法诊断事件未拒绝")
	}
}
