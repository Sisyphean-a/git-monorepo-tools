package main

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"time"

	"git-monorepo-tools/internal/desktop"
	"git-monorepo-tools/internal/monitor"
	"git-monorepo-tools/internal/terminal"
	"git-monorepo-tools/snapshot"
	"github.com/wailsapp/wails/v3/pkg/application"
)

type workspaceService interface {
	BuildAppSnapshot(snapshot.Request) (snapshot.AppSnapshot, error)
	BuildWorkspaceBootstrap(snapshot.Request) (snapshot.WorkspaceBootstrap, error)
	TestGitConnection(string, snapshot.Request) (string, error)
	RefreshRepo(string, snapshot.Request) (snapshot.RepoSnapshotUpdate, error)
	MutateRepo(string, string, snapshot.Request, snapshot.RepoActionRequest) (snapshot.RepoSnapshotUpdate, error)
	RunBatch(string, snapshot.Request) (snapshot.BatchResult, error)
	GetRepoLog(string, snapshot.Request) (snapshot.RepoLog, error)
	GetRepoHistory(string, snapshot.Request, int, int) (snapshot.RepoHistoryPage, error)
	GetCommitDetail(string, snapshot.Request, string) (snapshot.CommitDetail, error)
	ListRepoDirectory(string, snapshot.Request, string) ([]snapshot.RepoTreeEntry, error)
	ReadRepoFile(string, snapshot.Request, string) (snapshot.RepoFileContent, error)
	ReadRepoFileIfChanged(string, snapshot.Request, string, string) (*snapshot.RepoFileContent, error)
	SetReadActivity(string, bool)
	CleanupReadResources()
	Close() error
	GetWorkingDiffFiles(string, snapshot.Request) ([]snapshot.FileChange, error)
	GetFileDiff(snapshot.FileDiffRequest) (snapshot.FileDiff, error)
	GenerateCommitMessage(string, snapshot.Request, snapshot.AICommitSettings) (string, error)
	RunRepoCommand(snapshot.RepoCommandRequest) (snapshot.RepoCommandResult, error)
	StreamRepoCommand(snapshot.RepoCommandRequest, func(string)) (snapshot.RepoCommandResult, error)
	StopRepoCommand(string) error
}

type desktopGateway interface {
	PickFolder() (string, error)
	OpenFolder(string) error
	OpenLocalPath(string) error
	RevealInExplorer(string) error
	OpenTerminal(string) error
	OpenConflicts(string) error
	ReadClipboardImagePath() (string, error)
	ReadClipboardText() (string, error)
}

type terminalGateway interface {
	EnsureSession(terminal.TerminalSessionRequest) (terminal.TerminalSessionInfo, error)
	CreateSession(terminal.TerminalSessionRequest) (terminal.TerminalSessionInfo, error)
	RestartSession(string, int, int) (terminal.TerminalSessionInfo, error)
	CloseSession(string) error
	WriteInput(string, string) error
	Resize(string, int, int) error
	CloseAll()
	ResourceSessions() []terminal.ResourceSession
}

type App struct {
	emit              terminal.Emitter
	workspace         workspaceService
	desktop           desktopGateway
	terminals         terminalGateway
	terminalLog       *terminal.DiagnosticLog
	monitor           *monitor.Sampler
	backgroundTasks   *snapshot.BackgroundTasks
	docker            *snapshot.DockerProjects
	maintenanceCancel context.CancelFunc
	maintenanceDone   chan struct{}
}

func NewApp() (*App, error) {
	root, err := os.Getwd()
	if err != nil {
		return nil, err
	}
	cacheDir, err := os.UserCacheDir()
	if err != nil {
		return nil, err
	}
	app := newApp(snapshot.NewService(root), desktop.New())
	app.emit = func(name string, payload any) {
		application.Get().Event.Emit(name, payload)
	}
	app.terminalLog = terminal.NewDiagnosticLog(filepath.Join(cacheDir, "git-monorepo-tools", "logs"))
	return app, nil
}

func newApp(workspace workspaceService, desktopClient desktopGateway) *App {
	app := &App{workspace: workspace, desktop: desktopClient, docker: snapshot.NewDockerProjects()}
	app.backgroundTasks = snapshot.NewBackgroundTasks(func(state snapshot.BackgroundTaskState) {
		if app.emit != nil {
			app.emit("background-task-state", state)
		}
	})
	app.monitor = monitor.NewSampler(func() []monitor.TerminalScope {
		if app.terminals == nil {
			return nil
		}
		resources := app.terminals.ResourceSessions()
		result := make([]monitor.TerminalScope, 0, len(resources))
		for _, resource := range resources {
			scope := monitor.TerminalScope{SessionID: resource.Info.SessionID, RepoID: resource.Info.RepoID, RepoPath: resource.Info.RepoPath, Shell: resource.Info.Shell, StartedAt: resource.Info.StartedAt, RootPID: resource.Root.PID, RootCreatedAt: resource.Root.CreatedAt, Error: resource.Error}
			for _, member := range resource.Members {
				scope.Members = append(scope.Members, monitor.ProcessIdentity{PID: member.PID, CreatedAt: member.CreatedAt})
			}
			result = append(result, scope)
		}
		return result
	})
	return app
}

func (a *App) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	a.recordTerminalEvent(terminal.DiagnosticEvent{FrontendDiagnostic: terminal.FrontendDiagnostic{Event: "app.start"}})
	a.terminals = terminal.NewManager(a.emit, a.recordTerminalEvent)
	a.monitor.Start()
	maintenanceCtx, cancel := context.WithCancel(ctx)
	a.maintenanceCancel = cancel
	a.maintenanceDone = make(chan struct{})
	go func() {
		defer close(a.maintenanceDone)
		ticker := time.NewTicker(snapshot.ReadResourceCleanupInterval)
		defer ticker.Stop()
		for {
			select {
			case <-maintenanceCtx.Done():
				return
			case <-ticker.C:
				a.workspace.CleanupReadResources()
			}
		}
	}()
	return nil
}

func (a *App) ServiceShutdown() error {
	if a.monitor != nil {
		a.monitor.Stop()
	}
	if a.maintenanceCancel != nil {
		a.maintenanceCancel()
		<-a.maintenanceDone
	}
	if a.docker != nil {
		a.docker.Close()
	}
	if a.backgroundTasks != nil {
		if err := a.backgroundTasks.Close(); err != nil {
			log.Printf("关闭后台任务失败：%v", err)
		}
	}
	if err := a.workspace.Close(); err != nil {
		log.Printf("关闭工作区资源失败：%v", err)
	}
	if a.terminals != nil {
		a.terminals.CloseAll()
	}
	a.recordTerminalEvent(terminal.DiagnosticEvent{FrontendDiagnostic: terminal.FrontendDiagnostic{Event: "app.stop"}})
	return nil
}

func (a *App) recordTerminalEvent(event terminal.DiagnosticEvent) {
	if a.terminalLog == nil {
		return
	}
	if err := a.terminalLog.Write("backend", event); err != nil {
		log.Printf("写入终端诊断日志失败（%s）：%v", a.terminalLog.Path(), err)
	}
}

func (a *App) RecordTerminalDiagnostic(event terminal.FrontendDiagnostic) error {
	if err := event.Validate(); err != nil {
		return err
	}
	if a.terminalLog == nil {
		return errors.New("终端诊断日志尚未初始化")
	}
	return a.terminalLog.Write("frontend", terminal.DiagnosticEvent{FrontendDiagnostic: event})
}

// GetResourceMonitorState 返回采样器的只读视图，并续租面板观察窗口；采样生命周期由 ServiceStartup/ServiceShutdown 拥有。
func (a *App) GetResourceMonitorState() (monitor.State, error) {
	if a.monitor == nil {
		return monitor.State{}, errors.New("资源监控尚未初始化")
	}
	return a.monitor.Observe(), nil
}

func (a *App) SetReadActivity(repoID string, fileBrowserActive bool) {
	a.workspace.SetReadActivity(repoID, fileBrowserActive)
}

func (a *App) GetSnapshot(request snapshot.Request) (snapshot.AppSnapshot, error) {
	return a.workspace.BuildAppSnapshot(request)
}

func (a *App) GetWorkspaceBootstrap(request snapshot.Request) (snapshot.WorkspaceBootstrap, error) {
	return a.workspace.BuildWorkspaceBootstrap(request)
}

func (a *App) TestGitConnection(repoID string, request snapshot.Request) (string, error) {
	return a.workspace.TestGitConnection(repoID, request)
}

func (a *App) RefreshRepo(repoID string, request snapshot.Request) (snapshot.RepoSnapshotUpdate, error) {
	return a.workspace.RefreshRepo(repoID, request)
}

func (a *App) MutateRepo(repoID, action string, request snapshot.Request, body snapshot.RepoActionRequest) (snapshot.RepoSnapshotUpdate, error) {
	return a.workspace.MutateRepo(repoID, action, request, body)
}

func (a *App) RunBatch(operation string, request snapshot.Request) (snapshot.BatchResult, error) {
	return a.workspace.RunBatch(operation, request)
}

func (a *App) GetRepoLog(repoID string, request snapshot.Request) (snapshot.RepoLog, error) {
	return a.workspace.GetRepoLog(repoID, request)
}

func (a *App) GetRepoHistory(repoID string, request snapshot.Request, offset, limit int) (snapshot.RepoHistoryPage, error) {
	return a.workspace.GetRepoHistory(repoID, request, offset, limit)
}

func (a *App) GetCommitDetail(repoID string, request snapshot.Request, hash string) (snapshot.CommitDetail, error) {
	return a.workspace.GetCommitDetail(repoID, request, hash)
}

func (a *App) ListRepoDirectory(repoID string, request snapshot.Request, relativePath string) ([]snapshot.RepoTreeEntry, error) {
	return a.workspace.ListRepoDirectory(repoID, request, relativePath)
}

func (a *App) ReadRepoFile(repoID string, request snapshot.Request, relativePath string) (snapshot.RepoFileContent, error) {
	return a.workspace.ReadRepoFile(repoID, request, relativePath)
}

func (a *App) ReadRepoFileIfChanged(repoID string, request snapshot.Request, relativePath, revision string) (*snapshot.RepoFileContent, error) {
	return a.workspace.ReadRepoFileIfChanged(repoID, request, relativePath, revision)
}

func (a *App) GetWorkingDiffFiles(repoID string, request snapshot.Request) ([]snapshot.FileChange, error) {
	return a.workspace.GetWorkingDiffFiles(repoID, request)
}

func (a *App) GetFileDiff(request snapshot.FileDiffRequest) (snapshot.FileDiff, error) {
	return a.workspace.GetFileDiff(request)
}

func (a *App) GenerateCommitMessage(repoID string, request snapshot.Request, settings snapshot.AICommitSettings) (string, error) {
	return a.workspace.GenerateCommitMessage(repoID, request, settings)
}

type CommandOutput struct {
	StreamID string `json:"streamId"`
	Chunk    string `json:"chunk"`
}

func (a *App) RunRepoCommand(request snapshot.RepoCommandRequest) (snapshot.RepoCommandResult, error) {
	if request.StreamID == "" {
		return a.workspace.RunRepoCommand(request)
	}
	return a.workspace.StreamRepoCommand(request, func(chunk string) {
		a.emit("repo-command-output", CommandOutput{StreamID: request.StreamID, Chunk: chunk})
	})
}

func (a *App) StopRepoCommand(streamID string) error {
	return a.workspace.StopRepoCommand(streamID)
}

func (a *App) GetDockerProject(repoID, repoPath string) (snapshot.DockerProject, error) {
	return a.docker.Inspect(repoID, repoPath)
}

func (a *App) StartDockerOperation(repoID, repoPath, action, service string) (snapshot.DockerOperation, error) {
	return a.docker.Start(repoID, repoPath, action, service)
}

func (a *App) GetDockerOperation(repoID string, includeOutput bool) *snapshot.DockerOperation {
	return a.docker.Operation(repoID, includeOutput)
}

func (a *App) ReadDockerLogs(repoID, repoPath, service string) (snapshot.DockerOutput, error) {
	return a.docker.Logs(repoID, repoPath, service)
}

func (a *App) ListBackgroundTasks() []snapshot.BackgroundTaskState {
	return a.backgroundTasks.List()
}

func (a *App) StartBackgroundTask(request snapshot.BackgroundTaskRequest) (snapshot.BackgroundTaskState, error) {
	return a.backgroundTasks.Start(request)
}

func (a *App) StopBackgroundTask(repoID, taskID string) error {
	return a.backgroundTasks.Stop(repoID, taskID)
}

func (a *App) ReadBackgroundTaskLog(repoID, taskID string, runID, cursor int64) (snapshot.BackgroundTaskLog, error) {
	return a.backgroundTasks.ReadLog(repoID, taskID, runID, cursor)
}

func (a *App) ForgetBackgroundTask(repoID, taskID string) error {
	return a.backgroundTasks.Forget(repoID, taskID)
}

func (a *App) PickFolder() (string, error) {
	return a.desktop.PickFolder()
}

func (a *App) OpenFolder(path string) error {
	return a.desktop.OpenFolder(path)
}

func (a *App) OpenLocalPath(path string) error {
	return a.desktop.OpenLocalPath(path)
}

func (a *App) RevealInExplorer(path string) error {
	return a.desktop.RevealInExplorer(path)
}

func (a *App) OpenTerminal(path string) error {
	return a.desktop.OpenTerminal(path)
}

func (a *App) OpenConflicts(path string) error {
	return a.desktop.OpenConflicts(path)
}

func (a *App) ReadClipboardImagePath() (string, error) {
	return a.desktop.ReadClipboardImagePath()
}

func (a *App) ReadClipboardText() (string, error) {
	return a.desktop.ReadClipboardText()
}

func (a *App) EnsureTerminalSession(request terminal.TerminalSessionRequest) (terminal.TerminalSessionInfo, error) {
	manager, err := a.terminalManager()
	if err != nil {
		return terminal.TerminalSessionInfo{}, err
	}
	return manager.EnsureSession(request)
}

func (a *App) CreateTerminalSession(request terminal.TerminalSessionRequest) (terminal.TerminalSessionInfo, error) {
	manager, err := a.terminalManager()
	if err != nil {
		return terminal.TerminalSessionInfo{}, err
	}
	return manager.CreateSession(request)
}

func (a *App) RestartTerminalSession(sessionID string, cols, rows int) (terminal.TerminalSessionInfo, error) {
	manager, err := a.terminalManager()
	if err != nil {
		return terminal.TerminalSessionInfo{}, err
	}
	return manager.RestartSession(sessionID, cols, rows)
}

func (a *App) CloseTerminalSession(sessionID string) error {
	manager, err := a.terminalManager()
	if err != nil {
		return err
	}
	return manager.CloseSession(sessionID)
}

func (a *App) WriteTerminalInput(sessionID, data string) error {
	manager, err := a.terminalManager()
	if err != nil {
		return err
	}
	return manager.WriteInput(sessionID, data)
}

func (a *App) ResizeTerminal(sessionID string, cols, rows int) error {
	manager, err := a.terminalManager()
	if err != nil {
		return err
	}
	return manager.Resize(sessionID, cols, rows)
}

func (a *App) terminalManager() (terminalGateway, error) {
	if a.terminals == nil {
		return nil, errors.New("终端管理器尚未初始化")
	}
	return a.terminals, nil
}
