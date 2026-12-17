package main

import (
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/w32"
	"golang.org/x/sys/windows"
)

// Wails 3.1.0 在激活栈内调用 MoveFocus 会破坏微软拼音的光标定位。
// 等窗口激活完成后再交给 Wails，升级时核对 wailsapp/wails#6596。
func configureWindowFocus(options *application.Options) {
	const (
		deferredActivate = w32.WM_APP + 0x301
		deferredFocus    = w32.WM_APP + 0x302
		gaRoot           = 2
	)
	getAncestor := windows.NewLazySystemDLL("user32.dll").NewProc("GetAncestor")
	// 窗口过程只在 UI 线程执行。仅放行本次同步重投，嵌套的焦点变化仍需排队。
	var replay uint32
	options.Windows.WndProcInterceptor = func(hwnd uintptr, msg uint32, wp, lp uintptr) (uintptr, bool) {
		if msg != 0 && msg == replay {
			replay = 0
			return 0, false
		}
		var deferred uint32
		switch msg {
		case w32.WM_ACTIVATE:
			if state := uint16(wp); state != w32.WA_ACTIVE && state != w32.WA_CLICKACTIVE {
				return 0, false
			}
			deferred = deferredActivate
		case w32.WM_SETFOCUS:
			deferred = deferredFocus
		case deferredActivate, deferredFocus:
			root, _, _ := getAncestor.Call(w32.GetFocus(), gaRoot)
			if root != hwnd {
				return 0, true
			}
			replay = w32.WM_ACTIVATE
			if msg == deferredFocus {
				replay = w32.WM_SETFOCUS
			}
			w32.SendMessage(hwnd, replay, wp, lp)
			replay = 0
			return 0, true
		default:
			return 0, false
		}
		if !w32.PostMessage(hwnd, deferred, wp, lp) {
			log.Printf("排队恢复 WebView2 焦点失败，窗口=%#x 消息=%#x", hwnd, msg)
		}
		// Windows 仍需立即完成默认激活处理，才能为宿主或其子窗口建立键盘焦点。
		return w32.DefWindowProc(hwnd, msg, wp, lp), true
	}
}
