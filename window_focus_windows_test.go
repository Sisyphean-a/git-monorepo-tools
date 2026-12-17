package main

import (
	"runtime"
	"syscall"
	"testing"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/w32"
	"golang.org/x/sys/windows"
)

func TestWindowsWebViewFocusAfterActivation(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	var options application.Options
	configureWindowFocus(&options)
	var received []uint32
	var child uintptr
	proc := syscall.NewCallback(func(hwnd uintptr, msg uint32, wp, lp uintptr) uintptr {
		if intercept := options.Windows.WndProcInterceptor; intercept != nil {
			if result, handled := intercept(hwnd, msg, wp, lp); handled {
				return result
			}
		}
		if msg == w32.WM_ACTIVATE || msg == w32.WM_SETFOCUS {
			received = append(received, msg)
			// 用原生子窗口模拟 Wails 把键盘焦点交给 WebView2。
			if msg == w32.WM_SETFOCUS || uint16(wp) != w32.WA_INACTIVE {
				w32.SetFocus(child)
			}
		}
		return w32.DefWindowProc(hwnd, msg, wp, lp)
	})
	name := w32.MustStringToUTF16Ptr("GitMonorepoTools.FocusTest")
	instance := w32.GetModuleHandle("")
	wc := w32.WNDCLASSEX{WndProc: proc, ClassName: name, Instance: instance}
	wc.Size = uint32(unsafe.Sizeof(wc))
	if w32.RegisterClassEx(&wc) == 0 {
		t.Fatal("注册测试窗口失败")
	}
	defer windows.NewLazySystemDLL("user32.dll").NewProc("UnregisterClassW").Call(uintptr(unsafe.Pointer(name)), instance)
	host := w32.CreateWindowEx(0, name, nil, w32.WS_POPUP, 0, 0, 0, 0, 0, 0, instance, nil)
	if host == 0 {
		t.Fatal("创建测试窗口失败")
	}
	defer w32.DestroyWindow(host)
	child = w32.CreateWindowEx(0, w32.MustStringToUTF16Ptr("STATIC"), nil, w32.WS_CHILD, 0, 0, 0, 0, host, 0, instance, nil)
	if child == 0 {
		t.Fatal("创建测试子窗口失败")
	}
	drain := func() {
		var msg w32.MSG
		for w32.PeekMessage(&msg, host, w32.WM_APP, 0xffff, w32.PM_REMOVE) {
			w32.DispatchMessage(&msg)
		}
	}
	w32.SetFocus(host)
	if w32.GetFocus() != host {
		t.Fatal("测试宿主未获得焦点")
	}
	if len(received) != 0 {
		t.Fatalf("激活时同步进入 Wails 焦点处理: %v", received)
	}
	drain()
	if w32.GetFocus() != child {
		t.Fatalf("宿主没有把焦点交给子窗口: %v", received)
	}
	for _, reason := range []uintptr{w32.WA_ACTIVE, w32.WA_CLICKACTIVE} {
		received = nil
		w32.SendMessage(host, w32.WM_ACTIVATE, reason, 0)
		if len(received) != 0 {
			t.Fatal("激活栈内不应移动 WebView 焦点")
		}
		drain()
		if len(received) == 0 || received[0] != w32.WM_ACTIVATE || w32.GetFocus() != child {
			t.Fatalf("子窗口激活未正确交付: %v", received)
		}
	}
	w32.SendMessage(host, w32.WM_ACTIVATE, w32.WA_ACTIVE, 0)
	w32.SetFocus(0)
	received = nil
	w32.SendMessage(host, w32.WM_ACTIVATE, w32.WA_INACTIVE, 0)
	if len(received) != 1 {
		t.Fatal("失活应立即交付")
	}
	drain()
	if len(received) != 1 || w32.GetFocus() != 0 {
		t.Fatalf("失活后旧消息仍然恢复焦点: %v", received)
	}
}
