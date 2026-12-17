# 终端运行时

- scope: workspace

## 契约

- 默认终端按仓库路径复用会话：`EnsureTerminalSession` 返回现有会话或创建新会话。用户新增的终端标签调用 `CreateTerminalSession`，即使同一仓库已有终端也必须创建独立会话；独立标签只在创建它的仓库处展示，切换仓库时不得复用或展示其他仓库的会话。工作区主标签的选择按仓库独立保留，首次打开仓库默认展示“变更”，切回仓库时恢复该仓库此前选择。固定默认终端在离开当前终端页签（切换其它页签或项目）且没有使用内容时，立即释放表面并通过 `CloseTerminalSession` 终止会话，不等待定时器。自动回收沿用输入使用状态判定：Shell 初始提示符、路径和原始后端输出不单独算使用内容；xterm `onData` 还包含自动协议回复，CSI / OSC / DCS 等回复仍原样转发给后端，但不得被当成用户草稿阻止回收；已提交的非空命令、未提交草稿（含输入法组合与空白输入）及待完成的用户粘贴均须保留，输入先在排队时标记，不能等后端写入返回后才保护；输入法组合结束后仍须等 xterm 交付实际输入，不能在两者间误判为空。Shell 历史召回或光标编辑使输入内容无法可靠还原时也须保留，明确取消输入或“清空”后才能重新判空。用户“清空”或成功重新打开会话后重置命令与草稿标记，仍在途的输入继续受保护。回收先停止输入焦点与尺寸调度、使表面事件绑定失效，再等待在途的创建或重启及其迟到会话真正关闭；回收完成前快速返回不得复用将被关闭的会话。回收失败保留实际原因并显式展示，不冒充关闭成功。项目处于“检查中”时终端表面仍保持挂载，避免切换使使用状态和既有输出丢失；固定终端已关闭且项目只剩一个独立终端页签时，该页签按同样规则回收空会话：不删除或重命名页签，回收完成后切回才新建独立会话；会话有输入内容时继续保留。项目还有其他终端页签时，独立终端切走不自动回收。关闭独立终端标签调用 `CloseTerminalSession` 时，必须先让会话不再可复用，再终止对应进程。`RestartTerminalSession` 只替换指定会话。关闭固定终端 tab 与关闭独立终端 tab 走同一回收路径：先使表面事件绑定失效并让会话不可复用，再通过 `CloseTerminalSession` 终止进程，关闭后该仓库不再显示固定终端页签。
- 终端输入按会话串行写入；会话结束、未知会话和启动失败必须显式报错。
- 中文输入法每次选词和标点只交付一次，连续相同输入须分别保留。xterm 6 在组合结束或按键码 229 后延迟读取 textarea。组合或待读期间，非 ASCII `keypress` 和重复的 229 不再让 xterm 逐字发送或重复安排读取，浏览器仍正常写入。普通 `insertText` 仅在字符已追加到本次待读范围时交由组合路径发送。读取结束后的独立输入仍须保留。
- xterm 失焦会清空 textarea。终端调整布局时，组合输入或等待读取期间不得重置焦点，已切走的终端不得恢复焦点。见 `src/app/components/terminal-ime-input.ts`、`terminal-ime-focus.ts`、`RepoTerminalSurface`。Windows 窗口激活时的输入法定位由[桌面宿主](wails-bridge.md)处理。
- 设置的“终端操作”分类提供默认关闭的“右键复制/粘贴”：仅开启时，终端区域右键有选区就复制并清除选区，无选区就触发应用粘贴；关闭时不接管右键，保留默认右键行为。此偏好存于本地 `AppSettings.terminalOperations.rightClickCopyPaste`，固定终端与独立终端共用，保存后现有终端立即生效，键盘快捷键不受影响。Windows 的 `Ctrl+V`、`Alt+V` 和开启该选项后的右键粘贴由应用读取剪贴板，并先尝试图片、确认无图片后再读取文本。图片读取不得用 `IsClipboardFormatAvailable` 或枚举格式作启动前门卫：延迟渲染和注册格式可能在该层返回假阴性。`App.ReadClipboardImagePath` 每次直接启动隐藏的 STA PowerShell，对 `.NET Clipboard.GetImage()` 以及注册的 `PNG`/`image/png` 数据流进行有界重试；专用退出码表示“确认无图片”，其他进程错误必须保留。只有非空 PNG 已落为 `%TEMP%/pi-clipboard-*.png` 后才按输入队列写入终端；读取异常、重试耗尽、文件缺失或空文件不得回退为文本或原始 `Ctrl+V` 并报告成功。图片导出使用独立的 5 秒冷启动预算，文本读取使用 2 秒预算。确认无图片后，`App.ReadClipboardText` 在同一锁定 OS 线程上完成 `OpenClipboard`、`GetClipboardData` 和 `CloseClipboard`，依次支持 `CF_UNICODETEXT`、`CF_TEXT`、`CF_OEMTEXT`；剪贴板为空或读取失败均不得发送原始 `Ctrl+V`。普通终端文本仍使用 xterm 的粘贴转换。已确认 Pi 会话则要求 `TerminalProtocolStateMachine` 同时观测到 Pi 的 OSC 0 标题（`π` 或 `π - <非空名称>`）、已请求且已由 xterm 确认的 bracketed paste、以及已请求或已协商的增强键盘；这时文本绕过 `terminal.paste`，将 `CRLF`、`CR` 和 `LF` 统一为原始 LF 后作为一次输入队列写入，图片仍写临时 PNG 路径。Pi 其后有普通输出正在等待 xterm 异步解析时，此资格仍有效；Pi 启动后的 cmd/npm 子进程可短暂改写同一终端的 OSC 0 标题，因此已确认的 Pi 身份必须跨这类非 Pi 标题保持，直到 Pi 关闭 bracketed paste 或增强键盘、出现不完整 Pi 标题，或会话结束后才回到默认路径。`repo-terminal-shortcuts.ts` 的 `windowsTerminalShortcutRules` 是 Pi Windows 输入归一的唯一配置位置：只有完整匹配的 `Shift+Enter`、`Ctrl+J`、`Ctrl+Backspace`、`Ctrl+V`、`Alt+V` 和有选区时的 `Ctrl+C` 被应用接管；其余按键及额外修饰键（包括 `Ctrl+←/→`）均保持 xterm 透传。`Shift+Enter` 与 `Ctrl+J` 都发送原始 LF，作为 Pi 跨终端稳定识别的新行输入；`Ctrl+Backspace` 发送 `Ctrl+W`，匹配 PowerShell PSReadLine 的按词删除绑定。
- 后端把终端输出合并为批次再通过 `repo-terminal-output` 事件发送；`terminalSession` 在发送 `repo-terminal-exit` 前关闭批次，所以尾部输出一定先到达。前端 `terminal-workspace` module 通过最小 `TerminalRuntime` interface 拥有会话 lifecycle、按 `sessionId` 的事件分发和按仓库的状态聚合，不能把一个终端的事件写入另一个终端。`TerminalSurfaceSession` 独占表面会话的启动、重启、当前会话记录、事件绑定和释放；会话创建和 xterm 绑定之间到达的输出和退出码按会话缓存，绑定时严格先回放输出再交付退出；每会话最多缓存 1 MiB，溢出必须显式失败且不得回放部分流。最后一个表面释放后清理未交付数据并停止重新缓存。各终端在暂时不可见时，除满足上述空会话自动回收条件者外，必须持续写入自身 xterm，项目切换不得由前端中转层裁剪输出或清空已有历史；历史淘汰仅遵循 xterm 自身的正常滚动缓冲策略。`RepoTerminalSurface` 只负责 xterm 显示、输入转发、协议事件转交和状态机效果执行，不直接订阅运行时事件、管理会话绑定或判断 Pi 兼容状态。
- 终端输出中的 HTTP(S) URL、`file://` 本机 URL 和 Windows 盘符绝对路径由 `RepoTerminalSurface` 注册的 xterm 链接提供器识别；只有用户按住 Ctrl 单击时才执行打开操作。HTTP(S) URL 交给系统浏览器，本地目标交给 `OpenLocalPath`；链接文本不是可信输入，不能拼入 shell 命令。无效、相对或不存在的本地目标必须在桌面层显式失败并显示终端提示。
- 应用关闭时终止全部会话；Windows ConPTY 进程放入 kill-on-close Job，避免遗留子进程。每次创建 Windows 终端时，后端都必须从系统和当前用户的注册表环境变量重新构建子进程环境：新增、更新或删除变量后，新终端立即生效，已存在终端保持原值；用户 `Path` 位于系统 `Path` 之前，且 `REG_EXPAND_SZ` 值在新环境中展开。
- 资源监控通过 `Manager.ResourceSessions` 读取当前会话的不可变元数据与原生进程身份，不创建、重启或终止会话。管理器只在锁内复制会话引用，在锁外执行 Job 查询，避免系统调用阻塞会话管理；Windows host 的查询和终止持有句柄读锁，`Wait` 在句柄写锁内回收 Job 与 Shell 句柄并记录已关闭状态，防止并发查询使用已回收或复用的句柄。级联归属、汇总及命令行隐私规则统一由 `requirements/CONTEXT.md` 定义。
- `TerminalProtocolStateMachine` 接收交给 xterm 的输出副本、xterm 解析完成和终端输入，拥有协议快照与 Pi LF 粘贴资格；每个观察方法只返回快照是否变化，绝不筛除、改写、路由或直接写入原始输出，也不产生需要调用方执行的终端副作用。`RepoTerminalSurface` 只据此刷新诊断快照，不自行判断协议条件。状态机在 xterm `onWriteParsed` 后读取公开的受控粘贴 mode，并在 `onData` 观察键盘协商响应。为处理跨块控制序列保留的输出尾部只能补全未完成的序列，不能重新应用此前已完整匹配的协议状态。它还从 OSC 0 标题识别默认 Pi 标题；Pi 身份在其输入协议存续期间跨子进程标题保持，且仅与已确认的 Pi 输入协议组合后决定粘贴运输路径。终端诊断弹窗因此能区分“Pi 已请求”“输出待 xterm 处理”“xterm 已确认”和“已收到协商响应”。
- Windows 内嵌终端以 Windows 11 为支持范围，使用[随包 ConPTY](../../internal/terminal/conptyassets/README.md) 创建、缩放、释放和关闭伪控制台，加载失败显式报错，不回退到系统实现。系统 ConPTY 可能丢弃 Pi 在开启 VT 输入前写出的鼠标模式；测试必须保留这个顺序，确认备用屏幕和鼠标模式到达 xterm，xterm 编码的 SGR 滚轮上报必须到达子进程 stdin；前端不补写模式、不伪造滚轮。
- Pi 多行文本粘贴继续以原始 LF 送入子进程，避免每行被当作提交。
- 不依赖真实时钟的后端脚本化 host 和前端假 Wails 测试负责事件先后、缓存上限和回放；快捷键与协议观察器使用纯函数测试。真实 ConPTY/PowerShell 测试仅是带 `windows && integration` 标签的 Windows 烟测。

## 输入观测

终端键盘按钮打开观测面板后才在内存记录输入链路，关闭即清空。排查重复上屏时，对照组合事件、普通输入事件、xterm 编码与后端写入。组合开始和普通文本写入前的位置是页面内的输入框矩形，无法据此还原系统候选窗位置。打开面板会移动终端并恢复焦点，可能改变复现条件。见 `src/app/components/terminal-input-inspector-modal.tsx`。

## 正式版诊断日志

- 正式版默认持续记录终端生命周期，不依赖诊断构建或打开输入观测弹窗。日志位于 `os.UserCacheDir()/git-monorepo-tools/logs/terminal.jsonl`（Windows 为 `%LOCALAPPDATA%\git-monorepo-tools\logs\terminal.jsonl`）；追加写入并按 4 MiB 轮转，保留 `.1`、`.2` 两份备份，只轮转自己的日志文件。
- `DiagnosticLog` 拥有持久化与轮转；`App` 组合前后端记录到同一文件。每条包含写入时间、应用 PID、来源和会话标识；前端还附观测时间与递增序号，以区分桥接到达顺序。前端只在保留布尔状态变化、页面进入/离开、清空和回收时记录，不逐键或逐块输出写日志。
- 日志只接收受控事件、状态标记和长度，不记录命令、终端输入/输出、草稿或剪贴板正文。前端绑定按字段白名单接收并校验事件与状态；异常详情仅来自后端生命周期。输入观测弹窗的正文记录仍只存在于原有显式观测流程，不进入持久日志。
- 后端记录创建/复用、重启/关闭请求与结果、会话解绑、Kill/句柄关闭结果、输出读取结束、进程 Wait 和退出事件发送；错误字段必须保留原生终止失败。关闭接口返回不等同实际进程退出，诊断以 Wait 与退出事件证据为准，不因日志补齐改变既有回收语义。
- 日志写入、轮转失败必须显式报告：前端绑定拒绝请求并由调用方报告，后台生命周期通过标准日志报告；诊断失败不得阻止关闭或覆盖原始终端错误。代码锚点：`internal/terminal/diagnostic_log.go`、`internal/terminal/manager.go`、`App.RecordTerminalDiagnostic`、`TerminalWorkspace.recordDiagnostic`、`RepoTerminalSurface.reportRetention`。

## 代码锚点

`internal/terminal/manager.go`、`internal/terminal/manager_lifecycle_test.go`、`internal/terminal/resources.go`、`internal/terminal/resources_windows.go`、`internal/terminal/resources_windows_test.go`、`internal/terminal/output_batcher.go`、`internal/terminal/host_windows.go`、`internal/terminal/conpty_windows.go`、`internal/terminal/conpty_mouse_windows_test.go`、`internal/terminal/conpty_input_windows_test.go`、`internal/desktop/clipboard_windows.go`、`app.go`、`src/app/features/terminal/terminal-workspace.tsx`、`src/app/features/terminal/terminal-command-tracker.ts`、`src/app/features/terminal/terminal-command-tracker.test.ts`、`src/app/components/repo-terminal-surface.tsx`、`src/app/components/terminal-link-provider.ts`、`src/app/components/repo-terminal-shortcuts.ts`、`src/app/components/terminal-protocol-observer.ts`、`src/app/components/terminal-protocol-observer.test.ts`。
