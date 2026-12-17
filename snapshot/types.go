package snapshot

type Request struct {
	ScanRoots        []ScanRoot       `json:"scanRoots"`
	IgnoredRepoPaths []string         `json:"ignoredRepoPaths"`
	Concurrency      int              `json:"concurrency"`
	PullStrategy     string           `json:"pullStrategy"`
	PushStrategy     string           `json:"pushStrategy"`
	TimeoutSeconds   int              `json:"timeoutSeconds"`
	RefreshRemotes   bool             `json:"refreshRemotes,omitempty"`
	Proxy            GitProxySettings `json:"proxy"`
	RepoPath         string           `json:"repoPath,omitempty"`
	RepoCategory     string           `json:"repoCategory,omitempty"`
	// Rule: 历史查看范围只由 GetRepoHistory 读取，其他快照请求忽略这两个字段。
	HistoryScope string   `json:"historyScope,omitempty"`
	HistoryRefs  []string `json:"historyRefs,omitempty"`
}

type RepoActionRequest struct {
	FileID       string `json:"fileId"`
	FilePath     string `json:"filePath"`
	Message      string `json:"message"`
	RepoPath     string `json:"repoPath"`
	RepoCategory string `json:"repoCategory"`
}

type FileDiffRequest struct {
	RepoID       string  `json:"repoId"`
	Snapshot     Request `json:"snapshot"`
	FilePath     string  `json:"filePath"`
	PreviousPath string  `json:"previousPath,omitempty"`
	Status       string  `json:"status"`
	Staged       bool    `json:"staged"`
	Untracked    bool    `json:"untracked"`
	CommitHash   string  `json:"commitHash,omitempty"`
	ParentHash   string  `json:"parentHash,omitempty"`
}

type RepoCommandRequest struct {
	RepoPath string           `json:"repoPath"`
	Command  string           `json:"command"`
	StreamID string           `json:"streamId,omitempty"`
	Proxy    GitProxySettings `json:"proxy"`
}

type RepoCommandResult struct {
	RepoPath  string `json:"repoPath"`
	Command   string `json:"command"`
	Output    string `json:"output"`
	ExitCode  int    `json:"exitCode"`
	StartedAt int64  `json:"startedAt"`
	EndedAt   int64  `json:"endedAt"`
}

type AICommitSettings struct {
	APIKey       string          `json:"apiKey"`
	BaseURL      string          `json:"baseUrl"`
	Model        string          `json:"model"`
	MaxDiffChars int             `json:"maxDiffChars"`
	StagedOnly   bool            `json:"stagedOnly"`
	Proxy        AIProxySettings `json:"proxy"`
}

type AIProxySettings struct {
	Enabled bool   `json:"enabled"`
	Host    string `json:"host"`
	Port    int    `json:"port"`
}

type GitProxySettings struct {
	Direct  bool   `json:"direct,omitempty"`
	Enabled bool   `json:"enabled"`
	Host    string `json:"host"`
	Port    int    `json:"port"`
}

type ScanRoot struct {
	Path     string `json:"path"`
	Category string `json:"category"`
}

type WorkspaceBootstrap struct {
	Repos          []Repo   `json:"repos"`
	SelectedRepoID string   `json:"selectedRepoId"`
	ScannedAt      string   `json:"scannedAt"`
	Categories     []string `json:"categories"`
}

type AppSnapshot struct {
	ScannedAt      string                `json:"scannedAt"`
	Categories     []string              `json:"categories"`
	Repos          []Repo                `json:"repos"`
	RepoDetails    map[string]RepoDetail `json:"repoDetails"`
	SelectedRepoID string                `json:"selectedRepoId"`
	PullResults    []PullResult          `json:"pullResults"`
}

type RepoSnapshotUpdate struct {
	Repo      RepoDetail `json:"repo"`
	ScannedAt string     `json:"scannedAt"`
}

type RemoteCheck struct {
	Status    string `json:"status"`
	CheckedAt string `json:"checkedAt"`
	Error     string `json:"error,omitempty"`
}

type Repo struct {
	ID           string       `json:"id"`
	Name         string       `json:"name"`
	Branch       string       `json:"branch"`
	HeadRevision string       `json:"headRevision"`
	RefsRevision string       `json:"refsRevision,omitempty"`
	Path         string       `json:"path"`
	Remote       string       `json:"remote"`
	Category     string       `json:"category"`
	Modified     int          `json:"modified"`
	Ahead        int          `json:"ahead"`
	Behind       int          `json:"behind"`
	Conflicts    int          `json:"conflicts"`
	Status       string       `json:"status"`
	ScanError    string       `json:"scanError,omitempty"`
	LastScan     string       `json:"lastScan"`
	RemoteCheck  *RemoteCheck `json:"remoteCheck,omitempty"`
	// Rule: 工作树分组只用于侧栏聚合；Repo 仍是工作树级身份与操作对象。
	WorktreeGroupID   string `json:"worktreeGroupId,omitempty"`
	WorktreeGroupName string `json:"worktreeGroupName,omitempty"`
	IsMainWorktree    bool   `json:"isMainWorktree,omitempty"`
}

type RepoDetail struct {
	Repo
	Files          []FileChange    `json:"files"`
	StagedCount    int             `json:"stagedCount"`
	UnstagedCount  int             `json:"unstagedCount"`
	ScannedAt      string          `json:"scannedAt"`
	History        []CommitSummary `json:"history"`
	HistoryTotal   int             `json:"historyTotal"`
	HistoryHasMore bool            `json:"historyHasMore"`
	DockerFiles    *DockerFiles    `json:"dockerFiles,omitempty"`
}

type FileChange struct {
	ID                string `json:"id"`
	Status            string `json:"status"`
	Path              string `json:"path"`
	Additions         int    `json:"additions"`
	Deletions         int    `json:"deletions"`
	Size              string `json:"size"`
	PreviousPath      string `json:"previousPath,omitempty"`
	SizeBytes         int64  `json:"sizeBytes,omitempty"`
	PreviousSize      string `json:"previousSize,omitempty"`
	PreviousSizeBytes int64  `json:"previousSizeBytes,omitempty"`
	Staged            bool   `json:"staged"`
	Untracked         bool   `json:"untracked,omitempty"`
}

type PullResult struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	Path        string       `json:"path"`
	Result      string       `json:"result"`
	Detail      string       `json:"detail"`
	Commits     int          `json:"commits,omitempty"`
	RemoteCheck *RemoteCheck `json:"remoteCheck,omitempty"`
}

type CommitSummary struct {
	Hash         string   `json:"hash"`
	ShortHash    string   `json:"shortHash"`
	Author       string   `json:"author"`
	Time         string   `json:"time"`
	Message      string   `json:"message"`
	Additions    int      `json:"additions"`
	Deletions    int      `json:"deletions"`
	Parents      int      `json:"parents"`
	ParentHashes []string `json:"parentHashes"`
	Refs         []string `json:"refs,omitempty"`
	Files        int      `json:"files"`
}

type CommitDetail struct {
	CommitSummary
	Body         string       `json:"body"`
	AuthorEmail  string       `json:"authorEmail"`
	CommittedAt  string       `json:"committedAt"`
	FilesChanged []string     `json:"filesChanged"`
	ChangedFiles []FileChange `json:"changedFiles"`
}

type RepoRef struct {
	Name      string `json:"name"`
	ShortName string `json:"shortName"`
	Kind      string `json:"kind"`
	Hash      string `json:"hash"`
	Current   bool   `json:"current,omitempty"`
}

type RepoHistoryPage struct {
	RepoID       string          `json:"repoId"`
	RepoName     string          `json:"repoName"`
	Path         string          `json:"path"`
	Offset       int             `json:"offset"`
	Limit        int             `json:"limit"`
	Total        int             `json:"total"`
	HasMore      bool            `json:"hasMore"`
	Scope        string          `json:"scope,omitempty"`
	SelectedRefs []string        `json:"selectedRefs,omitempty"`
	Refs         []RepoRef       `json:"refs,omitempty"`
	Commits      []CommitSummary `json:"commits"`
}

type RepoLog struct {
	RepoID   string `json:"repoId"`
	RepoName string `json:"repoName"`
	Path     string `json:"path"`
	Content  string `json:"content"`
}

type FileDiff struct {
	RepoID  string `json:"repoId"`
	Path    string `json:"path"`
	Staged  bool   `json:"staged"`
	Content string `json:"content"`
}

type RepoTreeEntry struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	IsDir bool   `json:"isDir"`
}

type RepoFileContent struct {
	Path     string `json:"path"`
	Content  string `json:"content"`
	Size     int64  `json:"size"`
	Revision string `json:"revision"`
}

type BatchResult struct {
	Updates   []RepoSnapshotUpdate `json:"updates,omitempty"`
	Results   []PullResult         `json:"results,omitempty"`
	Operation string               `json:"operation,omitempty"`
	ScannedAt string               `json:"scannedAt"`
}
