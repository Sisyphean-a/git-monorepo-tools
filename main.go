package main

import (
	"embed"
	"log"

	"git-monorepo-tools/internal/diagnostics"
	"git-monorepo-tools/internal/terminal"
	"git-monorepo-tools/snapshot"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:dist
var assets embed.FS

func init() {
	application.RegisterEvent[terminal.OutputEvent](terminal.OutputEventName)
	application.RegisterEvent[terminal.ExitEvent](terminal.ExitEventName)
	application.RegisterEvent[snapshot.BackgroundTaskState]("background-task-state")
	application.RegisterEvent[CommandOutput]("repo-command-output")
}

func main() {
	app, err := NewApp()
	if err != nil {
		log.Fatal(err)
	}

	localDiagnostics, diagnosticErr := diagnostics.Start()
	record := terminal.DiagnosticEvent{FrontendDiagnostic: terminal.FrontendDiagnostic{Event: "app.diagnostics.start"}}
	if diagnosticErr != nil {
		record.Error = diagnosticErr.Error()
		log.Printf("启动本机诊断入口失败：%v", diagnosticErr)
	} else {
		record.LocalDiagnosticURL = localDiagnostics.URL
	}
	app.recordTerminalEvent(record)

	const title = "Git Monorepo Tools"
	options := application.Options{
		Name:     title,
		Services: []application.Service{application.NewService(app)},
		Assets:   application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
	}
	configureWindowFocus(&options)
	host := application.New(options)
	window := host.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: title, Width: 1440, Height: 900,
		URL:             "/",
		DevToolsEnabled: true,
		KeyBindings: map[string]func(application.Window){
			"Ctrl+Shift+F12": func(window application.Window) { window.OpenDevTools() },
		},
	})
	bindWindowTheme(host, window)
	err = host.Run()
	if localDiagnostics != nil {
		if closeErr := localDiagnostics.Close(); closeErr != nil {
			log.Printf("关闭本机诊断入口失败：%v", closeErr)
		}
	}
	if err != nil {
		log.Fatal(err)
	}
}
