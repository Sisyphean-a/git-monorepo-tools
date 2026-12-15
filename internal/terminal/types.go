package terminal

import "time"

const (
	OutputEventName                    = "repo-terminal-output"
	ExitEventName                      = "repo-terminal-exit"
	defaultTerminalCols                = 120
	defaultTerminalRows                = 32
	defaultTerminalOutputFlushInterval = 16 * time.Millisecond
	defaultTerminalOutputBatchBytes    = 64 * 1024
)

type TerminalSessionRequest struct {
	RepoID   string `json:"repoId"`
	RepoPath string `json:"repoPath"`
	Cols     int    `json:"cols,omitempty"`
	Rows     int    `json:"rows,omitempty"`
}

type TerminalSessionInfo struct {
	SessionID string `json:"sessionId"`
	RepoID    string `json:"repoId"`
	RepoPath  string `json:"repoPath"`
	Shell     string `json:"shell"`
	StartedAt int64  `json:"startedAt"`
}

type OutputEvent struct {
	SessionID string `json:"sessionId"`
	Chunk     string `json:"chunk"`
}

type ExitEvent struct {
	SessionID string `json:"sessionId"`
	ExitCode  int    `json:"exitCode"`
}

func normalizeTerminalSize(cols, rows int) (int, int) {
	if cols < 2 {
		cols = defaultTerminalCols
	}
	if rows < 1 {
		rows = defaultTerminalRows
	}
	return cols, rows
}
