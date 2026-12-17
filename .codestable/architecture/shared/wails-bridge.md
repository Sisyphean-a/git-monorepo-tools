# Wails 桥接

- scope: workspace

## 契约

- `app.go` 是 Go 对前端暴露桌面能力的唯一入口；其 `workspaceService`、`desktopGateway` 和 `terminalGateway` 是可替换的后端边界。
- `app.go` 的 `App` 作为 Wails v3 Service 注册，`ServiceStartup` 和 `ServiceShutdown` 管理后台资源。`src/app/infrastructure/wails-client.ts` 集中调用生成的 TypeScript 绑定；`wails-runtime.ts` 从事件对象的 `data` 提取业务负载并返回取消订阅函数。前端业务代码通过 `src/app/application/ports.ts` 的端口访问，不直接碰 Wails。
- 仓库快照请求必须同时传递扫描根目录和已忽略项目路径，后端据此决定参与发现和扫描的仓库。
- 绑定失败必须作为 rejected promise 返回，调用方展示或传播实际错误；不得把绑定缺失伪装为成功。
- Windows 终端剪贴板经专用绑定读取：`App.ReadClipboardImagePath` 通过 STA 读取器返回临时 PNG 路径，`App.ReadClipboardText` 通过原生 Win32 文本格式返回字符串。前端只能通过运行时端口取得这些值，不能依赖 WebView 的 `navigator.clipboard`、浏览器 `paste` 事件或 Wails runtime `ClipboardGetText`，这些路径在桌面 WebView 中可能不派发或永久不返回。Wails 会把 Go 错误以字符串或对象形式拒绝，前端诊断必须保留非 `Error` 错误详情。
- `App.OpenLocalPath` 是前端请求系统默认程序打开本地文件或目录的唯一桥接：桌面层必须拒绝空值、相对路径和不存在目标，并以参数化进程调用执行，不能经 shell 拼接目标文本。
- `App.RevealInExplorer` 是前端在系统文件管理器中定位本地目标的唯一桥接：桌面层必须拒绝空值、相对路径和不存在目标，以参数化进程调用执行；目录直接打开，文件打开所在目录并选中该文件，不得把文件转交系统默认程序。文件页签右键菜单按被点击条目调用，仓库根目录仍由 `App.OpenFolder` 打开。
- 外部链接统一经 `src/app/infrastructure/wails-runtime.ts` 的 `openExternalURL`（`Browser.OpenURL`）交给系统默认浏览器；使用者包括终端链接、Markdown 预览外链和 Docker 容器已发布的本地端口，渲染层不得直接把链接交给 WebView 导航。
- 长输出使用事件：仓库终端为 `repo-terminal-output`、`repo-terminal-exit`，自定义命令为 `repo-command-output`；负载必须携带会话或流标识，避免不同仓库/命令串流。新增终端标签通过 `CreateTerminalSession` 创建独立会话，关闭时通过 `CloseTerminalSession` 显式终止。
- `RepoHistoryPage` 的提交摘要包含父提交哈希，供前端在不额外请求提交详情的前提下绘制历史拓扑。
- `App.GetWorkingDiffFiles` 只重新读取当前仓库已跟踪的暂存/未暂存文件状态和行数，不扫描未跟踪文件，也不计算文件系统大小；统一差异查看器用它快速建立清单，再通过 `App.GetFileDiff` 按当前文件读取正文。
- `App.GetFileDiff` 的 `commitHash` 为空时读取当前仓库暂存或未暂存差异；非空时读取该提交相对第一父提交的差异，根提交使用空树。历史重命名文件同时传递旧路径，保证单文件差异仍保留重命名语义。已取得提交详情时前端可把 `parentHash` 一并传入，后端直接复用第一父提交，省去每个文件重复解析父提交；省略时后端回退到原有解析路径。前端仍通过同一个应用层文件差异端口调用，仓库路径与分类作为目标传递。工作区文本 diff 为空时，后端再次定向校验当前 Git status：仍有对应暂存区变更则返回空 `content`，已消失或归属不符则拒绝请求；状态与文本差异的产品区别见 `requirements/CONTEXT.md`。
- `App.ListRepoDirectory`、`App.ReadRepoFile` 与 `App.ReadRepoFileIfChanged` 是仓库文件浏览的唯一桥接：目录只列出当前展开的一级并排除 `.git` 与 Git 忽略项；正文只读取当前选中的文本文件，附带大小和修改时间形成的字符串版本；条件读取在版本相同时返回 `null`，变化时才加载正文。后端必须校验仓库标识与路径、拒绝路径穿越及指向仓库外的符号链接，并对二进制或超过 1 MiB 的文件显式返回错误；基础仓库快照不得携带文件树或正文。连续目录读取复用当前仓库唯一的 `git check-ignore --stdin` 会话，并在忽略规则、索引或仓库切换后重建，应用关闭时回收，不能为每次展开重复启动 Git 进程。
- `App.GetResourceMonitorState` 是资源监控的唯一绑定：无参数返回采样器的只读视图（单调毫秒时间基准、有界数值历史、全程峰值、平均 CPU、最新快照或 `null`），读取同时续租面板观察窗口，驱动高频采样与进程树明细；停止读取后租约到期自动回到后台节奏，读侧不需要也不依赖显式关闭。内存字段为字节、CPU 为按逻辑核数归一化的百分比；主进程或系统总量查询失败时保留上一次快照并用错误字段表达；新增 File 池标签查询独立表达失败：`system.filePool` 为 `null` 且 `system.filePoolError` 保留原因，其他指标继续更新，历史点只在其覆盖的时间桶内没有任何已知 File 样本时才让 `filePoolCount` 与 `filePoolBytes` 为 `null`，首次或不可比较的 `netPerSecond` 为 `null`；子进程读取失败通过行级错误和 `null` 指标表达，未枚举进程树时 `children` 为 `null`，与已枚举且无子进程的 `[]` 区分，不能伪装成零占用。最新快照的 `terminals` 同样区分未采集的 `null` 与已采集的会话数组，元素只含会话、仓库、Shell、创建时间、根进程身份及独立归属错误；内部 Job 成员身份不经 JSON 暴露。子进程行用 `terminalSessionId` 关联会话，`label` 只传固定用途标签，`labelError` 与 `attributionError` 保留用途读取失败或归属冲突；不传原始命令行。采样生命周期由 `app.go` 的启动与关闭拥有，前端只轮询缓存。前端采样契约与指标归属由 `requirements/CONTEXT.md` 的资源监控规则定义。
- `App.SetReadActivity(repoID, fileBrowserActive)` 是读取资源生命周期的唯一桥接：空仓库标识表示窗口失焦或不可见，文件浏览标记只在当前文件页可读时为真；前端按调用顺序交付活动变化，后端不让失焦后的迟到目录请求保留持久会话。此绑定不终止命令或终端，缓存与回收策略由 `requirements/CONTEXT.md` 的读取资源规则定义。
- `App.StopRepoCommand` 是终止自定义命令的唯一桥接：按 `streamId` 定位运行中的命令并杀掉整棵进程树，未知或已结束的 `streamId` 必须返回错误，不得静默成功；前端只在命令运行中把它显示为“终止”，失败时必须恢复可重试状态。
- 后台任务经 `App.ListBackgroundTasks`、`StartBackgroundTask`、`StopBackgroundTask`、`ReadBackgroundTaskLog` 与 `ForgetBackgroundTask` 访问独立管理器；领域 DTO 与 `BackgroundTaskBackend` 对应，组件仍只调用应用层端口。`background-task-state` 只携带任务身份与状态，禁止携带日志；日志按项目 ID、配置 ID、runId 和字节游标显式读取，关闭弹窗不需要后端日志订阅或续租。会话、revision、游标与回收协议统一见 [后台任务运行时](background-tasks.md)。
- Docker 使用 `GetDockerProject`、`StartDockerOperation`、`GetDockerOperation`、`ReadDockerLogs`，经 `DockerBackend` 访问。Go 校验工作树标识与绝对路径，将参数化 CLI 固定到检测过的本地套接字，Compose 变更串行并核对同名容器的工作目录；仅有未证实归属的数据卷或网络时拒绝启动，不接管或删除。更新按构建、启动、检查分阶段：只拉取缺失且允许拉取的非构建镜像，启动不拉取同名远端标签，事后核对容器镜像并在有健康检查时等待通过。支持 Docker API 1.49 的引擎和 CLI 以容器实际平台将已捕获的镜像 ID 解析为平台清单后核对，不能用 OCI 索引 ID 与容器的镜像配置 ID 直接判不匹配；状态展示与更新校验共用此规则。仅保留最近一轮操作及有界输出，不落盘；Docker 页可见且聚焦时才读取运行中操作进度。App 退出取消本应用发出的 CLI 进程，不撤销已发生的 Docker 变更。
- `App.RecordTerminalDiagnostic` 是前端持久化终端生命周期元数据的唯一绑定；只接收结构化白名单，不接收终端正文，写入失败须拒绝。默认开启、轮转与隐私规则统一见[正式版诊断日志](terminal-runtime.md#正式版诊断日志)。
- Windows 窗口激活期间同步向 WebView2 交接焦点可能导致微软拼音丢失光标位置，候选窗出现在屏幕左上角。`main.go` 在创建应用前通过 `window_focus_windows.go` 配置 `WndProcInterceptor`，让 Windows 先完成激活，再将激活和获得焦点消息交给 Wails 3.1.0。只在焦点仍属于同一窗口树时恢复，失活立即交付。升级时核对 [Wails #6596](https://github.com/wailsapp/wails/pull/6596)，避免重复延后焦点。
- `frontend/bindings/` 只通过 `npm run bindings` 更新。事件在 `main.go` 注册类型；应用层端口不依赖 Wails。Windows 正式版保留 `git-monorepo-tools.exe` 和默认页面源，避免 WebView2 改用新配置目录或新的本地存储。

## 变更规则

新增或改动绑定时，同步检查 `app.go`、`wails-client.ts`、应用层端口和领域 DTO；如果改动事件负载，还要检查对应事件订阅和测试。

## 代码锚点

`app.go`、`internal/monitor/`、`snapshot/read_resources.go`、`snapshot/file_diff.go`、`snapshot/repo_files.go`、`snapshot/repo_ignore_session.go`、`snapshot/git_history.go`、`snapshot/command_runner.go`、`internal/desktop/client.go`、`src/app/infrastructure/wails-client.ts`、`src/app/application/ports.ts`、`src/app/infrastructure/wails-app-backend.ts`、`src/app/features/diff/`、`src/app/features/files/`、`src/app/components/diff-viewer-modal.tsx`、`src/app/components/repo-files-tab.tsx`、`src/app/features/terminal/terminal-workspace.tsx`。
