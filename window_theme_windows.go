package main

import (
	"log"
	"strconv"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

func bindWindowTheme(host *application.App, window *application.WebviewWindow) {
	host.Event.On("window-theme", func(event *application.CustomEvent) {
		data, ok := event.Data.(map[string]any)
		dark, valid := data["dark"].(bool)
		if !ok || !valid {
			log.Print("窗口主题格式无效")
			return
		}
		var mode uint32
		if dark {
			mode = 1
		}
		attrs := []struct {
			id    uint32
			name  string
			value uint32
		}{
			{windows.DWMWA_USE_IMMERSIVE_DARK_MODE, "dark", mode},
			{windows.DWMWA_CAPTION_COLOR, "caption", 0},
			{windows.DWMWA_TEXT_COLOR, "text", 0},
			{windows.DWMWA_BORDER_COLOR, "border", 0},
		}
		for i := 1; i < len(attrs); i++ {
			color, _ := data[attrs[i].name].(string)
			if len(color) != 7 || color[0] != '#' {
				log.Printf("窗口主题颜色格式无效：%s", attrs[i].name)
				return
			}
			rgb, err := strconv.ParseUint(color[1:], 16, 24)
			if err != nil {
				log.Printf("解析窗口主题颜色失败：%v", err)
				return
			}
			// Windows COLORREF 的低字节是红色。
			attrs[i].value = uint32(rgb&0xff<<16 | rgb&0xff00 | rgb>>16)
		}
		application.InvokeAsync(func() {
			hwnd := windows.HWND(uintptr(window.NativeWindow()))
			if hwnd == 0 {
				return
			}
			for _, attr := range attrs {
				if err := windows.DwmSetWindowAttribute(hwnd, attr.id, unsafe.Pointer(&attr.value), 4); err != nil {
					log.Printf("应用窗口主题 %s 失败：%v", attr.name, err)
				}
			}
		})
	})
}
