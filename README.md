# Git Monorepo Tools

这是一个 Wails 桌面应用。Go 负责仓库扫描、Git 操作、终端和系统能力，React 负责界面与交互编排。Windows 版支持 Windows 11，不再支持 Windows 10。

## 架构

后端依赖方向：`app.go` 只负责把 Wails 和各模块接起来，业务能力分别放在：

- `snapshot/`：仓库扫描、Git 状态、历史与变更详情。
- `internal/terminal/`：终端会话、输出批处理与进程管理。
- `internal/desktop/`：目录选择、打开目录、终端和冲突工具等系统能力。

前端依赖方向：组件 -> 应用层 -> 领域层；外部调用通过应用层定义的接口注入。

- `src/app/domain/`：纯业务类型和数据转换，不依赖 React、Wails。
- `src/app/application/`：页面状态和业务流程，只依赖接口，不直接调用 Wails。
- `src/app/infrastructure/`：Wails 调用和本地设置存储，是外部能力的具体实现。
- `src/app/features/`：命令、终端等可独立演进的功能模块。
- `src/app/components/`：展示与交互组件；`App.tsx` 只组装各层。

新增能力时，先把业务规则放进 `domain`，再由 `application` 编排；只有访问系统或存储时才修改 `infrastructure`。后端按能力归入现有模块，避免继续向根目录增加实现文件。

## 开发

Windows 11 下使用 Go 1.26 和 Node.js 24。首次开发在仓库根目录执行：

```sh
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
npm ci
```

确保 Go 的可执行文件目录在 `PATH` 中，`wails3 version` 应输出 `v3.1.0`。桌面开发和构建均会自动生成绑定。单独修改 Go 服务或事件契约后，可执行 `npm run bindings` 更新 `frontend/bindings/`，不要手改生成文件。

- Wails 桌面开发：`npm run dev`
- Web 预览：`npm run web:dev`

## 构建

- Wails 桌面构建：`npm run build`，产物为 `build/bin/git-monorepo-tools.exe`
- Web 构建：`npm run web:build`

## 现场排障（Windows）

用同一个正式版，不必切换诊断版。问题出现后尽量保持应用打开，不刷新、不重启。

- **页面卡顿、显示不全：**让应用窗口获得焦点，按 `Ctrl+Shift+F12`。用 DevTools 的 Elements 检查布局，或用 Performance 录制仍在发生的卡顿。不启动浏览器远程调试端口。
- **后台操作慢、一直不结束：**先在 PowerShell 查本次启动的诊断地址，再取 goroutine 栈。多开时对照日志中的 `pid` 选择对应实例。

  ```powershell
  $log = "$env:LOCALAPPDATA\git-monorepo-tools\logs\terminal.jsonl"
  $entry = Select-String -Path $log -SimpleMatch '"event":"app.diagnostics.start"' | Select-Object -Last 1
  $base = ($entry.Line | ConvertFrom-Json).localDiagnosticUrl
  curl.exe --fail "$base/debug/pprof/goroutine"
  ```

  需要 CPU 或内存时，将路径换成 `/debug/pprof/profile`（固定采样 5 秒）或 `/debug/pprof/heap`，用 `curl.exe --output` 保存采样，再用 `go tool pprof` 分析。如果日志没有地址，检查对应记录的 `error`；如果地址已过期，找当前实例的启动记录。
- **问题已经消失：**查看同目录的终端滚动日志（`terminal.jsonl`、`.1`、`.2`）。实时采样不能还原未记录的历史。
