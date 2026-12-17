package snapshot

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestBatchUpdatesReportStatusReadFailureAfterSuccessfulOperation(t *testing.T) {
	for _, operation := range []string{"pulled", "pushed"} {
		t.Run(operation, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "missing-repo")
			id := repoIDForPath(path)
			states := []batchRepoState{{entry: repoEntry{repoPath: path}}}
			results := []PullResult{{ID: id, Path: path, Result: operation, Commits: 3}}
			updates := defaultGitExecutor().buildBatchUpdates(states, results)
			if len(updates) != 1 || updates[0].Repo.ScanError == "" {
				t.Fatalf("failed scan snapshot must be published: %#v", updates)
			}
			if results[0].Result != "failed" || results[0].Commits != 3 || !strings.Contains(results[0].Detail, "操作已完成，但刷新仓库状态失败") {
				t.Fatalf("must distinguish operation completion from failed read: %#v", results)
			}
		})
	}
}

func TestBatchPullPrioritizesUnsafeWorktreeReasons(t *testing.T) {
	for _, repo := range []RepoDetail{
		{Repo: Repo{Remote: "—", Conflicts: 1}},
		{Repo: Repo{Remote: "origin", Ahead: 1, Behind: 1, Conflicts: 1}},
	} {
		result := defaultGitExecutor().executePullAll(repo, "ff-only")
		if result.Result != "failed" || !strings.Contains(result.Detail, "冲突") {
			t.Fatalf("conflicts must remain the primary refusal: %#v", result)
		}
	}
	for _, repo := range []RepoDetail{
		{Repo: Repo{Remote: "—", Modified: 1}},
		{Repo: Repo{Remote: "origin", Ahead: 1, Behind: 1}, Files: []FileChange{{Path: "local.txt"}}},
	} {
		result := defaultGitExecutor().executePullAll(repo, "ff-only")
		if result.Result != "skipped" || !strings.Contains(result.Detail, "本地") {
			t.Fatalf("local changes must remain visible as the refusal: %#v", result)
		}
	}
}

func TestEnsurePullReadyPreservesReasonsAndBlocksCountOnlyChanges(t *testing.T) {
	cases := []struct {
		name string
		repo RepoDetail
		want string
	}{
		{name: "scan error", repo: RepoDetail{Repo: Repo{ScanError: "cannot read tracked.txt"}}, want: "cannot read tracked.txt"},
		{name: "conflicts", repo: RepoDetail{Repo: Repo{Conflicts: 2}}, want: "2 个冲突"},
		{name: "count only", repo: RepoDetail{Repo: Repo{Modified: 7}}, want: "7 个文件"},
		{name: "file paths", repo: RepoDetail{Files: []FileChange{{Path: "a.txt"}, {Path: "a.txt", Staged: true}, {Path: " b.txt "}}}, want: "2 个文件）：\na.txt\n b.txt "},
		{name: "no upstream", repo: RepoDetail{Repo: Repo{Remote: "—"}}, want: "upstream"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ensurePullReady(tc.repo)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected %q, got %v", tc.want, err)
			}
		})
	}
	if err := ensurePullReady(RepoDetail{Repo: Repo{Remote: "origin", Behind: 3}}); err != nil {
		t.Fatalf("clean tracked branch must remain pullable: %v", err)
	}
}

func TestGetRepoHistoryMarksUnknownTotalWhenMoreCommitsRemain(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	for index := 0; index < 3; index++ {
		commitTestFile(t, repoPath, "tracked.txt", strings.Repeat("x", index+1)+"\n", "commit")
	}

	service := NewService(root)
	request := Request{ScanRoots: []ScanRoot{{Path: root, Category: "测试"}}}
	snapshot, err := service.BuildAppSnapshot(request)
	if err != nil {
		t.Fatalf("build snapshot: %v", err)
	}
	if len(snapshot.Repos) != 1 {
		t.Fatalf("expected one repo, got %d", len(snapshot.Repos))
	}
	history := snapshot.RepoDetails[snapshot.Repos[0].ID].History
	if history == nil || len(history) != 0 {
		t.Fatal("expected app snapshot to defer commit history")
	}

	page, err := service.GetRepoHistory(snapshot.Repos[0].ID, request, 0, 2)
	if err != nil {
		t.Fatalf("get repo history: %v", err)
	}
	if !page.HasMore {
		t.Fatal("expected more history pages")
	}
	if page.Total != 0 {
		t.Fatalf("expected unknown total while more history remains, got %d", page.Total)
	}
	if len(page.Commits) != 2 {
		t.Fatalf("expected 2 commits, got %d", len(page.Commits))
	}
}

func TestGetRepoHistoryPagesWithoutDuplicatesOrOmissions(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	for index := 0; index < defaultHistoryPageSize+3; index++ {
		commitTestFile(t, repoPath, "tracked.txt", strings.Repeat("x", index+1)+"\n", fmt.Sprintf("commit-%d", index))
	}

	service := NewService(root)
	request := Request{ScanRoots: []ScanRoot{{Path: root, Category: "测试"}}}
	snapshot, err := service.BuildAppSnapshot(request)
	if err != nil {
		t.Fatalf("build snapshot: %v", err)
	}
	first, err := service.GetRepoHistory(snapshot.Repos[0].ID, request, 0, defaultHistoryPageSize)
	if err != nil {
		t.Fatalf("get first history page: %v", err)
	}
	second, err := service.GetRepoHistory(snapshot.Repos[0].ID, request, len(first.Commits), defaultHistoryPageSize)
	if err != nil {
		t.Fatalf("get second history page: %v", err)
	}
	seen := map[string]bool{}
	for _, commit := range append(first.Commits, second.Commits...) {
		if seen[commit.Hash] {
			t.Fatalf("duplicate commit across history pages: %s", commit.Hash)
		}
		seen[commit.Hash] = true
	}
	if len(seen) != defaultHistoryPageSize+3 {
		t.Fatalf("expected %d commits across pages, got %d", defaultHistoryPageSize+3, len(seen))
	}
}

func TestGetRepoHistoryIncludesAllBranchesAndParentHashes(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "tracked.txt", "base\n", "base")
	if _, err := runGitStrict(repoPath, []string{"branch", "feature"}); err != nil {
		t.Fatalf("create feature branch: %v", err)
	}
	commitTestFile(t, repoPath, "tracked.txt", "base\nmain\n", "main")
	if _, err := runGitStrict(repoPath, []string{"checkout", "feature"}); err != nil {
		t.Fatalf("checkout feature: %v", err)
	}
	commitTestFile(t, repoPath, "feature.txt", "feature\n", "feature")
	if _, err := runGitStrict(repoPath, []string{"checkout", "-"}); err != nil {
		t.Fatalf("checkout original branch: %v", err)
	}

	service := NewService(root)
	request := Request{ScanRoots: []ScanRoot{{Path: root, Category: "测试"}}}
	snapshot, err := service.BuildAppSnapshot(request)
	if err != nil {
		t.Fatalf("build snapshot: %v", err)
	}
	page, err := service.GetRepoHistory(snapshot.Repos[0].ID, request, 0, 10)
	if err != nil {
		t.Fatalf("get repo history: %v", err)
	}
	messages := map[string]CommitSummary{}
	for _, commit := range page.Commits {
		messages[commit.Message] = commit
	}
	feature, ok := messages["feature"]
	if !ok {
		t.Fatalf("expected history across all branches, got %#v", page.Commits)
	}
	if feature.Parents != 1 || len(feature.ParentHashes) != 1 || feature.ParentHashes[0] == "" {
		t.Fatalf("expected feature parent hash, got %#v", feature)
	}
}

func TestGetRepoHistoryReturnsEmptySliceForRepositoryWithoutCommits(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	service := NewService(root)
	request := Request{ScanRoots: []ScanRoot{{Path: root, Category: "测试"}}}
	snapshot, err := service.BuildAppSnapshot(request)
	if err != nil {
		t.Fatalf("build snapshot: %v", err)
	}

	page, err := service.GetRepoHistory(snapshot.Repos[0].ID, request, 0, 2)
	if err != nil {
		t.Fatalf("get repo history: %v", err)
	}
	if page.Commits == nil || len(page.Commits) != 0 {
		t.Fatalf("expected empty commits slice, got %#v", page.Commits)
	}
}

func TestGetRepoLogReturnsSummariesWithoutFileStats(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "large-change.txt", strings.Repeat("x\n", 32), "feat: concise log")

	service := NewService(root)
	request := Request{ScanRoots: []ScanRoot{{Path: root, Category: "测试"}}}
	snapshot, err := service.BuildAppSnapshot(request)
	if err != nil {
		t.Fatalf("build snapshot: %v", err)
	}
	log, err := service.GetRepoLog(snapshot.Repos[0].ID, request)
	if err != nil {
		t.Fatalf("get repo log: %v", err)
	}
	if !strings.Contains(log.Content, "feat: concise log") {
		t.Fatalf("expected commit summary, got %q", log.Content)
	}
	if strings.Contains(log.Content, "large-change.txt") {
		t.Fatalf("expected no file statistics, got %q", log.Content)
	}
}

func TestRunBatchConcurrentHonorsConfiguredWorkerLimit(t *testing.T) {
	states := make([]batchRepoState, 4)
	started := make(chan struct{}, len(states))
	release := make(chan struct{})
	done := make(chan []PullResult, 1)
	var active atomic.Int32
	var peak atomic.Int32

	go func() {
		done <- runBatchConcurrent(states, 2, func(_ batchRepoState) PullResult {
			current := active.Add(1)
			for current > peak.Load() && !peak.CompareAndSwap(peak.Load(), current) {
			}
			started <- struct{}{}
			<-release
			active.Add(-1)
			return PullResult{}
		})
	}()

	<-started
	<-started
	if peak.Load() != 2 {
		t.Fatalf("expected two concurrent batch operations, got %d", peak.Load())
	}
	close(release)
	if results := <-done; len(results) != len(states) {
		t.Fatalf("expected %d results, got %d", len(states), len(results))
	}
}

func TestSortBatchStatesMatchesSnapshotOrder(t *testing.T) {
	service := NewService("E:/workspace/pinned")
	states := []batchRepoState{
		{detail: RepoDetail{Repo: Repo{Name: "zeta", Path: "E:/workspace/zeta", Modified: 1}}},
		{detail: RepoDetail{Repo: Repo{Name: "pinned", Path: "E:/workspace/pinned"}}},
		{detail: RepoDetail{Repo: Repo{Name: "alpha", Path: "E:/workspace/alpha", Modified: 1}}},
	}

	sorted := service.sortBatchStates(states)
	paths := []string{sorted[0].detail.Path, sorted[1].detail.Path, sorted[2].detail.Path}
	if !slices.Equal(paths, []string{"E:/workspace/pinned", "E:/workspace/alpha", "E:/workspace/zeta"}) {
		t.Fatalf("unexpected batch order: %v", paths)
	}
}

func TestGetCommitDetailSupportsMultiLineBody(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "tracked.txt", "base\n", "init")
	commitWithBody(t, repoPath, "tracked.txt", "base\nnext\n", "feat: add detail", "line one\n\nline three")

	service := NewService(root)
	request := Request{ScanRoots: []ScanRoot{{Path: root, Category: "测试"}}}
	snapshot, err := service.BuildAppSnapshot(request)
	if err != nil {
		t.Fatalf("build snapshot: %v", err)
	}
	if len(snapshot.Repos) != 1 {
		t.Fatalf("expected one repo, got %d", len(snapshot.Repos))
	}

	hash, err := runGitStrict(repoPath, []string{"rev-parse", "HEAD"})
	if err != nil {
		t.Fatalf("rev-parse HEAD: %v", err)
	}
	detail, err := service.GetCommitDetail(snapshot.Repos[0].ID, request, hash)
	if err != nil {
		t.Fatalf("get commit detail: %v", err)
	}
	if detail.Message != "feat: add detail" {
		t.Fatalf("expected subject to survive, got %q", detail.Message)
	}
	if detail.Body != "line one\n\nline three" {
		t.Fatalf("expected multiline body, got %q", detail.Body)
	}
	if detail.Files != 1 {
		t.Fatalf("expected one changed file, got %d", detail.Files)
	}
	if len(detail.FilesChanged) != 1 || detail.FilesChanged[0] != "tracked.txt" {
		t.Fatalf("expected tracked.txt in files changed, got %#v", detail.FilesChanged)
	}
	if len(detail.ChangedFiles) != 1 || detail.ChangedFiles[0].Path != "tracked.txt" {
		t.Fatalf("expected tracked.txt change details, got %#v", detail.ChangedFiles)
	}
	if detail.ChangedFiles[0].Status != "M" || detail.ChangedFiles[0].Additions != 1 || detail.ChangedFiles[0].Deletions != 0 {
		t.Fatalf("unexpected tracked.txt change details: %#v", detail.ChangedFiles[0])
	}
}

func TestGetWorkingDiffFilesIncludesUntrackedAndKeepsStageBoundaries(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "tracked.txt", "base\n", "init")

	if err := os.WriteFile(filepath.Join(repoPath, "tracked.txt"), []byte("base\nstaged\n"), 0o644); err != nil {
		t.Fatalf("write staged change: %v", err)
	}
	if _, err := runGitStrict(repoPath, []string{"add", "--", "tracked.txt"}); err != nil {
		t.Fatalf("stage change: %v", err)
	}
	if err := os.WriteFile(filepath.Join(repoPath, "tracked.txt"), []byte("base\nstaged\nunstaged\n"), 0o644); err != nil {
		t.Fatalf("write unstaged change: %v", err)
	}
	if err := os.WriteFile(filepath.Join(repoPath, "新用户召回.md"), []byte("untracked"), 0o644); err != nil {
		t.Fatalf("write untracked file: %v", err)
	}

	files, err := NewService(root).GetWorkingDiffFiles(repoIDForPath(repoPath), Request{
		RepoPath: repoPath, RepoCategory: "测试",
	})
	if err != nil {
		t.Fatalf("get working diff files: %v", err)
	}
	if len(files) != 3 {
		t.Fatalf("expected staged, unstaged and untracked entries, got %#v", files)
	}
	if files[0].Path != "tracked.txt" || !files[0].Staged || files[1].Path != "tracked.txt" || files[1].Staged {
		t.Fatalf("expected stage boundaries to remain visible, got %#v", files)
	}
	if file := files[2]; file.Path != "新用户召回.md" || !file.Untracked || file.Staged || file.Status != "A" || file.Additions != 1 {
		t.Fatalf("expected untracked addition, got %#v", file)
	}
}

func TestGetFileDiffReadsCommitAgainstParent(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "tracked.txt", "base\n", "init")
	commitTestFile(t, repoPath, "tracked.txt", "base\ncommit\n", "change")

	service, repoID, request := buildFileDiffFixture(t, root)
	hash, err := runGitStrict(repoPath, []string{"rev-parse", "HEAD"})
	if err != nil {
		t.Fatalf("resolve commit hash: %v", err)
	}
	diff, err := service.GetFileDiff(FileDiffRequest{
		RepoID: repoID, Snapshot: request, FilePath: "tracked.txt", CommitHash: hash,
	})
	if err != nil {
		t.Fatalf("get commit diff: %v", err)
	}
	if !strings.Contains(diff.Content, "+commit") || strings.Contains(diff.Content, "+base") {
		t.Fatalf("unexpected commit diff: %q", diff.Content)
	}
}

func TestGetFileDiffReadsRootCommitAgainstEmptyTree(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "root.txt", "root\n", "root commit")

	service, repoID, request := buildFileDiffFixture(t, root)
	hash, err := runGitStrict(repoPath, []string{"rev-parse", "HEAD"})
	if err != nil {
		t.Fatalf("resolve root commit hash: %v", err)
	}
	diff, err := service.GetFileDiff(FileDiffRequest{
		RepoID: repoID, Snapshot: request, FilePath: "root.txt", CommitHash: hash,
	})
	if err != nil {
		t.Fatalf("get root commit diff: %v", err)
	}
	if !strings.Contains(diff.Content, "+root") {
		t.Fatalf("unexpected root commit diff: %q", diff.Content)
	}
}

func TestGetCommitDetailReportsRenamedFile(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "old.txt", "same\n", "init")
	if _, err := runGitStrict(repoPath, []string{"mv", "old.txt", "new.txt"}); err != nil {
		t.Fatalf("rename file: %v", err)
	}
	if _, err := runGitStrict(repoPath, []string{"commit", "-m", "rename"}); err != nil {
		t.Fatalf("commit rename: %v", err)
	}

	service, repoID, request := buildFileDiffFixture(t, root)
	hash, err := runGitStrict(repoPath, []string{"rev-parse", "HEAD"})
	if err != nil {
		t.Fatalf("resolve rename commit hash: %v", err)
	}
	detail, err := service.GetCommitDetail(repoID, request, hash)
	if err != nil {
		t.Fatalf("get rename commit detail: %v", err)
	}
	if len(detail.ChangedFiles) != 1 || detail.ChangedFiles[0].Status != "R" || detail.ChangedFiles[0].Path != "new.txt" || detail.ChangedFiles[0].PreviousPath != "old.txt" {
		t.Fatalf("expected renamed file detail, got %#v", detail.ChangedFiles)
	}
	diff, err := service.GetFileDiff(FileDiffRequest{
		RepoID: repoID, Snapshot: request, FilePath: "new.txt", PreviousPath: "old.txt", CommitHash: hash,
	})
	if err != nil {
		t.Fatalf("get renamed file diff: %v", err)
	}
	if !strings.Contains(diff.Content, "rename from old.txt") || !strings.Contains(diff.Content, "rename to new.txt") {
		t.Fatalf("expected rename metadata, got %q", diff.Content)
	}
}

func TestGetFileDiffReadsMergeCommitAgainstFirstParent(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "base.txt", "base\n", "base")
	if _, err := runGitStrict(repoPath, []string{"branch", "feature"}); err != nil {
		t.Fatalf("create feature branch: %v", err)
	}
	commitTestFile(t, repoPath, "main.txt", "main\n", "main")
	if _, err := runGitStrict(repoPath, []string{"checkout", "feature"}); err != nil {
		t.Fatalf("checkout feature: %v", err)
	}
	commitTestFile(t, repoPath, "feature.txt", "feature\n", "feature")
	if _, err := runGitStrict(repoPath, []string{"checkout", "-"}); err != nil {
		t.Fatalf("checkout main: %v", err)
	}
	if _, err := runGitStrict(repoPath, []string{"merge", "--no-ff", "feature", "-m", "merge feature"}); err != nil {
		t.Fatalf("merge feature: %v", err)
	}

	service, repoID, request := buildFileDiffFixture(t, root)
	hash, err := runGitStrict(repoPath, []string{"rev-parse", "HEAD"})
	if err != nil {
		t.Fatalf("resolve merge commit hash: %v", err)
	}
	diff, err := service.GetFileDiff(FileDiffRequest{
		RepoID: repoID, Snapshot: request, FilePath: "feature.txt", CommitHash: hash,
	})
	if err != nil {
		t.Fatalf("get merge commit diff: %v", err)
	}
	if !strings.Contains(diff.Content, "+feature") {
		t.Fatalf("unexpected merge commit diff: %q", diff.Content)
	}
}

func TestResolveRepoFromEntriesLoadsOnlyMatchingRepo(t *testing.T) {
	entries := []repoEntry{
		{repoPath: "E:/workspace/repo-a", category: "测试"},
		{repoPath: "E:/workspace/repo-b", category: "测试"},
	}
	targetPath := normalizePath("E:/workspace/repo-b")
	targetID := repoIDForPath(targetPath)
	calls := []string{}

	repo, err := resolveRepoFromEntries(targetID, entries, time.Unix(0, 0), func(entry repoEntry, scanTime time.Time) (repoSnapshot, error) {
		calls = append(calls, normalizePath(entry.repoPath))
		return repoSnapshot{
			detail: RepoDetail{
				Repo: Repo{
					ID:   repoIDForPath(entry.repoPath),
					Path: normalizePath(entry.repoPath),
				},
			},
		}, nil
	})
	if err != nil {
		t.Fatalf("expected repo to resolve, got %v", err)
	}
	if len(calls) != 1 || calls[0] != targetPath {
		t.Fatalf("expected only target repo to load, got %v", calls)
	}
	if repo.ID != targetID {
		t.Fatalf("expected resolved repo %q, got %q", targetID, repo.ID)
	}
}

func TestResolveRepoFromEntriesSkipsSnapshotLoadWhenRepoIDMissing(t *testing.T) {
	entries := []repoEntry{{repoPath: "E:/workspace/repo-a", category: "测试"}}
	loadCalls := 0

	_, err := resolveRepoFromEntries(repoIDForPath("E:/workspace/repo-b"), entries, time.Unix(0, 0), func(entry repoEntry, scanTime time.Time) (repoSnapshot, error) {
		loadCalls++
		return repoSnapshot{}, nil
	})
	if err == nil {
		t.Fatal("expected missing repo error")
	}
	if loadCalls != 0 {
		t.Fatalf("expected no snapshot loads for non-matching repo id, got %d", loadCalls)
	}
}

func TestResolveRepoPathHintBuildsMinimalRepoForCommit(t *testing.T) {
	repoPath := "E:/workspace/repo-a"
	repoID := repoIDForPath(repoPath)

	repo, ok := resolveRepoPathHint(repoID, "commit", repoPath, "测试")
	if !ok {
		t.Fatal("expected commit action to use path hint")
	}
	if repo.Path != normalizePath(repoPath) {
		t.Fatalf("expected normalized repo path %q, got %q", normalizePath(repoPath), repo.Path)
	}
	if repo.Category != "测试" {
		t.Fatalf("expected category to be preserved, got %q", repo.Category)
	}
}

func TestResolveRepoPathHintRejectsMismatchedRepoID(t *testing.T) {
	_, ok := resolveRepoPathHint(repoIDForPath("E:/workspace/repo-a"), "commit", "E:/workspace/repo-b", "测试")
	if ok {
		t.Fatal("expected mismatched path hint to be rejected")
	}
}

func TestResolveRepoByPathLoadsTargetSnapshot(t *testing.T) {
	targetPath := normalizePath("E:/workspace/repo-a")
	targetID := repoIDForPath(targetPath)
	loadCalls := 0

	repo, err := resolveRepoByPath(targetID, targetPath, "测试", time.Unix(0, 0), func(entry repoEntry, scanTime time.Time) (repoSnapshot, error) {
		loadCalls++
		return repoSnapshot{
			repo: Repo{ID: targetID},
			detail: RepoDetail{
				Repo: Repo{ID: targetID, Path: targetPath, Category: entry.category},
			},
		}, nil
	})
	if err != nil {
		t.Fatalf("expected repo path resolution to succeed, got %v", err)
	}
	if loadCalls != 1 {
		t.Fatalf("expected one snapshot load, got %d", loadCalls)
	}
	if repo.Path != targetPath {
		t.Fatalf("expected resolved repo path %q, got %q", targetPath, repo.Path)
	}
	if repo.Category != "测试" {
		t.Fatalf("expected resolved category to be preserved, got %q", repo.Category)
	}
}

func TestResolveRepoForActionWithLoadUsesPathHintForPull(t *testing.T) {
	targetPath := normalizePath("E:/workspace/repo-a")
	targetID := repoIDForPath(targetPath)
	loadCalls := 0
	entries := []repoEntry{{repoPath: "E:/workspace/repo-b", category: "测试"}}

	repo, err := resolveRepoForActionWithLoad(
		targetID,
		"pull",
		RepoActionRequest{RepoPath: targetPath, RepoCategory: "测试"},
		func() []repoEntry { return entries },
		time.Unix(0, 0),
		func(entry repoEntry, scanTime time.Time) (repoSnapshot, error) {
			loadCalls++
			return repoSnapshot{
				repo: Repo{ID: targetID},
				detail: RepoDetail{
					Repo: Repo{ID: targetID, Path: normalizePath(entry.repoPath), Category: entry.category},
				},
			}, nil
		},
	)
	if err != nil {
		t.Fatalf("expected pull action to resolve by path hint, got %v", err)
	}
	if loadCalls != 1 {
		t.Fatalf("expected one targeted snapshot load, got %d", loadCalls)
	}
	if repo.Path != targetPath {
		t.Fatalf("expected pull path hint to resolve %q, got %q", targetPath, repo.Path)
	}
	if repo.Category != "测试" {
		t.Fatalf("expected pull category to be preserved, got %q", repo.Category)
	}
}

func TestResolveRepoForActionWithLoadFallsBackToEntriesWhenHintInvalid(t *testing.T) {
	targetPath := normalizePath("E:/workspace/repo-a")
	targetID := repoIDForPath(targetPath)
	loadCalls := []string{}
	entries := []repoEntry{
		{repoPath: targetPath, category: "测试"},
		{repoPath: "E:/workspace/repo-b", category: "测试"},
	}

	repo, err := resolveRepoForActionWithLoad(
		targetID,
		"commit",
		RepoActionRequest{RepoPath: "E:/workspace/repo-b"},
		func() []repoEntry { return entries },
		time.Unix(0, 0),
		func(entry repoEntry, scanTime time.Time) (repoSnapshot, error) {
			loadCalls = append(loadCalls, normalizePath(entry.repoPath))
			return repoSnapshot{
				detail: RepoDetail{
					Repo: Repo{ID: repoIDForPath(entry.repoPath), Path: normalizePath(entry.repoPath)},
				},
			}, nil
		},
	)
	if err != nil {
		t.Fatalf("expected invalid hint to fall back to repo scan, got %v", err)
	}
	if len(loadCalls) != 1 || loadCalls[0] != targetPath {
		t.Fatalf("expected fallback to load only matching entry %q, got %v", targetPath, loadCalls)
	}
	if repo.ID != targetID {
		t.Fatalf("expected fallback repo %q, got %q", targetID, repo.ID)
	}
}

func TestResolveRepoForActionWithLoadRestoresMissingCategoryFromEntries(t *testing.T) {
	targetPath := normalizePath("E:/workspace/repo-a")
	targetID := repoIDForPath(targetPath)
	discoverCalls := 0

	repo, err := resolveRepoForActionWithLoad(
		targetID,
		"discard-all",
		RepoActionRequest{RepoPath: targetPath},
		func() []repoEntry {
			discoverCalls++
			return []repoEntry{{repoPath: targetPath, category: "测试"}}
		},
		time.Unix(0, 0),
		func(entry repoEntry, scanTime time.Time) (repoSnapshot, error) {
			return repoSnapshot{detail: RepoDetail{Repo: Repo{
				ID: repoIDForPath(entry.repoPath), Path: normalizePath(entry.repoPath), Category: entry.category,
			}}}, nil
		},
	)
	if err != nil {
		t.Fatalf("expected missing category to fall back to discovery, got %v", err)
	}
	if discoverCalls != 1 || repo.Category != "测试" {
		t.Fatalf("expected discovered category, calls=%d category=%q", discoverCalls, repo.Category)
	}
}

func TestResolveRepoForActionWithLoadSkipsDiscoveryWhenCommitHintValid(t *testing.T) {
	targetPath := normalizePath("E:/workspace/repo-a")
	targetID := repoIDForPath(targetPath)
	discoverCalls := 0
	loadCalls := 0

	repo, err := resolveRepoForActionWithLoad(
		targetID,
		"commit",
		RepoActionRequest{RepoPath: targetPath, RepoCategory: "测试"},
		func() []repoEntry {
			discoverCalls++
			return []repoEntry{{repoPath: "E:/workspace/repo-b", category: "测试"}}
		},
		time.Unix(0, 0),
		func(entry repoEntry, scanTime time.Time) (repoSnapshot, error) {
			loadCalls++
			return repoSnapshot{}, nil
		},
	)
	if err != nil {
		t.Fatalf("expected valid commit hint to resolve without discovery, got %v", err)
	}
	if discoverCalls != 0 {
		t.Fatalf("expected no repo discovery for valid commit hint, got %d", discoverCalls)
	}
	if loadCalls != 0 {
		t.Fatalf("expected no snapshot load for valid commit hint, got %d", loadCalls)
	}
	if repo.Path != targetPath {
		t.Fatalf("expected commit hint path %q, got %q", targetPath, repo.Path)
	}
	if repo.Category != "测试" {
		t.Fatalf("expected commit category to be preserved, got %q", repo.Category)
	}
}

func TestMutateRepoDiscardAllClearsTrackedAndUntrackedChanges(t *testing.T) {
	repoPath := t.TempDir()
	trackedPath := filepath.Join(repoPath, "tracked.txt")
	untrackedPath := filepath.Join(repoPath, "generated.txt")
	if _, err := runGitStrict(repoPath, []string{"init"}); err != nil {
		t.Fatalf("init repo: %v", err)
	}
	if _, err := runGitStrict(repoPath, []string{"config", "user.email", "test@example.com"}); err != nil {
		t.Fatalf("config email: %v", err)
	}
	if _, err := runGitStrict(repoPath, []string{"config", "user.name", "Test User"}); err != nil {
		t.Fatalf("config name: %v", err)
	}
	if err := os.WriteFile(trackedPath, []byte("base\n"), 0o644); err != nil {
		t.Fatalf("write tracked file: %v", err)
	}
	if _, err := runGitStrict(repoPath, []string{"add", "tracked.txt"}); err != nil {
		t.Fatalf("stage tracked file: %v", err)
	}
	if _, err := runGitStrict(repoPath, []string{"commit", "-m", "init"}); err != nil {
		t.Fatalf("commit seed file: %v", err)
	}
	if err := os.WriteFile(trackedPath, []byte("changed\n"), 0o644); err != nil {
		t.Fatalf("modify tracked file: %v", err)
	}
	if err := os.WriteFile(untrackedPath, []byte("temp\n"), 0o644); err != nil {
		t.Fatalf("write untracked file: %v", err)
	}
	if err := defaultGitExecutor().mutateRepo(RepoDetail{Repo: Repo{Path: normalizePath(repoPath)}}, "discard-all", Request{}, RepoActionRequest{}); err != nil {
		t.Fatalf("discard all changes: %v", err)
	}
	content, err := os.ReadFile(trackedPath)
	if err != nil || strings.TrimSpace(string(content)) != "base" {
		t.Fatalf("expected tracked file restored to HEAD, got %q, err=%v", string(content), err)
	}
	if _, err := os.Stat(untrackedPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected untracked file removed, got err=%v", err)
	}
	status, err := runGitStrict(repoPath, []string{"status", "--porcelain"})
	if err != nil {
		t.Fatalf("read final status: %v", err)
	}
	if status != "" {
		t.Fatalf("expected clean worktree after discard, got %q", status)
	}
}

func TestGetRepoLogOnlyRunsGitLog(t *testing.T) {
	root := t.TempDir()
	repoPath := filepath.Join(root, "repo")
	initTestRepo(t, repoPath)
	commitTestFile(t, repoPath, "file.txt", "content\n", "seed")

	binDir := t.TempDir()
	spyFile := filepath.Join(binDir, "spy.txt")
	var script string
	if runtime.GOOS == "windows" {
		script = "@echo off\r\necho %*>> \"" + spyFile + "\"\r\nif \"%2\"==\"log\" echo fake-log-marker\r\n"
	} else {
		script = "#!/bin/sh\necho \"$@\" >> \"" + spyFile + "\"\nif [ \"$2\" = \"log\" ]; then echo fake-log-marker; fi\n"
	}
	fakeGit := filepath.Join(binDir, "git")
	if runtime.GOOS == "windows" {
		fakeGit += ".cmd"
	}
	if err := os.WriteFile(fakeGit, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake git: %v", err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))

	service := NewService(root)
	request := Request{ScanRoots: []ScanRoot{{Path: root, Category: "测试"}}}
	repoID := createRepoID(filepath.Base(repoPath), normalizePath(repoPath))
	_, err := service.GetRepoLog(repoID, request)
	if err != nil {
		t.Fatalf("get repo log: %v", err)
	}

	spy, err := os.ReadFile(spyFile)
	if err != nil {
		t.Fatalf("read spy: %v", err)
	}
	calls := string(spy)
	if !strings.Contains(calls, "log") {
		t.Fatalf("expected git log call, got %q", calls)
	}
	for _, banned := range []string{"status", "diff", "fetch"} {
		if strings.Contains(calls, banned) {
			t.Fatalf("expected no %q call for read-only query, got %q", banned, calls)
		}
	}
}
