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

func windowTheme(text *uint32) *application.WindowTheme {
	return &application.WindowTheme{
		TitleBarColour:  application.NewRGBPtr(0x10, 0x18, 0x24),
		TitleTextColour: text,
		BorderColour:    application.NewRGBPtr(0x25, 0x32, 0x44),
	}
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
	host := application.New(application.Options{
		Name:     title,
		Services: []application.Service{application.NewService(app)},
		Assets:   application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
	})
	host.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: title, Width: 1440, Height: 900,
		URL:             "/",
		DevToolsEnabled: true,
		KeyBindings: map[string]func(application.Window){
			"Ctrl+Shift+F12": func(window application.Window) { window.OpenDevTools() },
		},
		Windows: application.WindowsWindow{
			Theme: application.Dark,
			CustomTheme: application.ThemeSettings{
				DarkModeActive:   windowTheme(application.NewRGBPtr(0xdd, 0xeb, 0xff)),
				DarkModeInactive: windowTheme(application.NewRGBPtr(0x5f, 0x70, 0x84)),
			},
		},
	})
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
