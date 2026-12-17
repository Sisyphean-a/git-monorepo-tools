package snapshot

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var (
	sleepForRemoteFetchRetry = time.Sleep
	runRemoteFetch           = func(executor gitExecutor, repoPath, remote string) error {
		_, err := executor.runGit(repoPath, []string{"fetch", "--prune", "--quiet", remote})
		return err
	}
)

type parsedStatus struct {
	branch       string
	headRevision string
	remote       string
	ahead        int
	behind       int
	conflicts    int
	entries      []string
}

func (executor gitExecutor) readStatus(repoPath string) (parsedStatus, error) {
	output, err := executor.runGitRaw(repoPath, []string{"status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--no-renames"})
	return parseStatus(output), err
}

func (executor gitExecutor) loadRepoStatus(repoPath string, refreshRemotes bool) (parsedStatus, *RemoteCheck, error) {
	if refreshRemotes {
		return executor.readStatusAfterRemoteSync(repoPath)
	}
	parsed, err := executor.readStatus(repoPath)
	return parsed, nil, err
}

func (executor gitExecutor) readStatusAfterRemoteSync(repoPath string) (parsedStatus, *RemoteCheck, error) {
	parsed, err := executor.readStatus(repoPath)
	if err != nil || parsed.remote == "—" {
		return parsed, nil, err
	}
	fetchErr := executor.refreshRemoteWithRetry(repoPath, parsed.remote)
	check := &RemoteCheck{Status: "success", CheckedAt: formatDateTime(time.Now())}
	if fetchErr != nil {
		check.Status = "error"
		check.Error = fetchErr.Error()
		return parsed, check, fetchErr
	}
	parsed, err = executor.readStatus(repoPath)
	return parsed, check, err
}

func (executor gitExecutor) refreshRemoteWithRetry(repoPath, remote string) error {
	// 远端检查的重试共享一次操作的超时预算，不延长手动拉取和推送的等待时间。
	deadline := time.Now().Add(executor.timeout)
	err := runRemoteFetch(executor, repoPath, remote)
	const delay = time.Second
	if err == nil || !transientGitFailure(err) || time.Until(deadline) <= delay {
		return err
	}
	sleepForRemoteFetchRetry(delay)
	executor.timeout = time.Until(deadline)
	if executor.timeout <= 0 {
		return err
	}
	return runRemoteFetch(executor, repoPath, remote)
}

func parseStatus(output string) parsedStatus {
	containsNUL := strings.Contains(output, "\x00")
	records := strings.Split(output, "\x00")
	if !containsNUL {
		records = strings.Split(output, "\n")
	}
	parsed := parsedStatus{branch: "HEAD", remote: "—", entries: []string{}}
	branchLine := "## HEAD"
	for _, record := range records {
		if !containsNUL {
			record = strings.TrimSuffix(record, "\r")
		}
		if record == "" {
			continue
		}
		switch {
		case strings.HasPrefix(record, "# branch.oid "):
			parsed.headRevision = strings.TrimPrefix(record, "# branch.oid ")
		case strings.HasPrefix(record, "# branch.head "):
			parsed.branch = strings.TrimPrefix(record, "# branch.head ")
		case strings.HasPrefix(record, "# branch.upstream "):
			upstream := strings.TrimPrefix(record, "# branch.upstream ")
			parsed.remote = strings.Split(upstream, "/")[0]
		case strings.HasPrefix(record, "# branch.ab "):
			fmt.Sscanf(strings.TrimPrefix(record, "# branch.ab "), "+%d -%d", &parsed.ahead, &parsed.behind)
		case strings.HasPrefix(record, "## "):
			branchLine = record
		case strings.HasPrefix(record, "? "):
			parsed.entries = append(parsed.entries, "?? "+strings.TrimPrefix(record, "? "))
		default:
			parsed.entries = append(parsed.entries, record)
		}
	}
	if branchLine != "## HEAD" || !strings.Contains(output, "# branch.") {
		parsed.branch = extractBranch(branchLine)
		parsed.remote = extractRemote(branchLine)
		parsed.ahead = extractCount(branchLine, "ahead")
		parsed.behind = extractCount(branchLine, "behind")
	}
	parsed.conflicts = countConflicts(parsed.entries)
	return parsed
}

type fileChangeGroup struct {
	stats       map[string]FileChange
	baseObjects map[string]string
	statsErr    error
	statusErr   error
	parseErr    error
	baseErr     error
}

func (executor gitExecutor) loadFileChangeGroup(repoPath string, staged bool) fileChangeGroup {
	stagedArgs := func(format string) []string {
		args := []string{"diff"}
		if staged {
			args = append(args, "--cached")
		}
		args = append(args, format, "-z", "--no-renames")
		if format == "--raw" {
			args = append(args, "--no-abbrev")
		}
		return args
	}

	statsOutput, statsErr := executor.runGitRaw(repoPath, stagedArgs("--numstat"))
	statusOutput, statusErr := executor.runGitRaw(repoPath, stagedArgs("--name-status"))
	stats, parseErr := parseNumstat(statsOutput, parseNameStatus(statusOutput))
	// The raw diff keeps the old blob ID even when the worktree path has already been deleted.
	baseOutput, baseErr := executor.runGitRaw(repoPath, stagedArgs("--raw"))

	return fileChangeGroup{
		stats: stats, baseObjects: parseDiffBaseObjects(baseOutput),
		statsErr: statsErr, statusErr: statusErr, parseErr: parseErr, baseErr: baseErr,
	}
}

func (executor gitExecutor) buildFileChanges(repoPath string, entries []string) ([]FileChange, error) {
	// Parse each stage before reading the next one so Git's raw output does not remain live together.
	staged := executor.loadFileChangeGroup(repoPath, true)
	unstaged := executor.loadFileChangeGroup(repoPath, false)
	mergeStatusOnlyChanges(entries, &staged, &unstaged)
	objectSizes, objectSizeErr := executor.readObjectSizes(repoPath, collectObjectIDs(staged.baseObjects, unstaged.baseObjects))
	stagedPreviousSizes, stagedPreviousSizeBytes := resolvePreviousSizes(staged.baseObjects, objectSizes)
	unstagedPreviousSizes, unstagedPreviousSizeBytes := resolvePreviousSizes(unstaged.baseObjects, objectSizes)

	changes := buildTrackedChanges(repoPath, staged.stats, stagedPreviousSizes, stagedPreviousSizeBytes, true)
	changes = append(changes, buildTrackedChanges(repoPath, unstaged.stats, unstagedPreviousSizes, unstagedPreviousSizeBytes, false)...)
	untracked, untrackedErr := executor.buildUntrackedChanges(repoPath, entries, changes)
	changes = append(changes, untracked...)
	slices.SortFunc(changes, compareFileChanges)
	return changes, firstGitError(
		staged.statsErr, staged.statusErr, unstaged.statsErr, unstaged.statusErr,
		staged.parseErr, unstaged.parseErr, staged.baseErr, unstaged.baseErr, objectSizeErr, untrackedErr,
	)
}

// Rule: status 是脏工作树的依据；换行规范化后 diff 可为空，仍保留文件与原 blob 大小，不把它伪装成干净。
func mergeStatusOnlyChanges(entries []string, staged, unstaged *fileChangeGroup) {
	for _, entry := range entries {
		fieldCount := 9
		if strings.HasPrefix(entry, "u ") {
			fieldCount = 11
		} else if !strings.HasPrefix(entry, "1 ") {
			continue
		}
		fields := strings.SplitN(entry, " ", fieldCount)
		if len(fields) != fieldCount || len(fields[1]) != 2 {
			continue
		}
		path := normalizePath(fields[fieldCount-1])
		for index, group := range []*fileChangeGroup{staged, unstaged} {
			code := fields[1][index]
			if code == '.' {
				continue
			}
			if _, exists := group.stats[path]; exists {
				continue
			}
			if group.stats == nil {
				group.stats = map[string]FileChange{}
			}
			group.stats[path] = FileChange{Path: path, Status: workingFileStatus(code)}
			if fieldCount == 9 && !isZeroObjectID(fields[6+index]) {
				group.baseObjects[path] = fields[6+index]
			}
		}
	}
}

// Flow: 差异查看器只读取已跟踪文件的状态和行数；未跟踪扫描、文件大小与正文均留到各自边界处理。
func (executor gitExecutor) loadWorkingDiffFiles(repoPath string) ([]FileChange, error) {
	statusOutput, statusErr := executor.runGitRaw(repoPath, []string{
		"status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames",
	})
	entries := strings.Split(statusOutput, "\x00")
	stagedStatuses, unstagedStatuses := parseWorkingStatus(entries)
	staged, stagedErr := executor.loadWorkingDiffStats(repoPath, true, stagedStatuses)
	unstaged, unstagedErr := executor.loadWorkingDiffStats(repoPath, false, unstagedStatuses)
	changes := buildWorkingDiffChanges(staged, true)
	changes = append(changes, buildWorkingDiffChanges(unstaged, false)...)
	untracked, untrackedErr := executor.buildUntrackedChanges(repoPath, entries, changes)
	changes = append(changes, untracked...)
	slices.SortFunc(changes, compareFileChanges)
	return changes, firstGitError(statusErr, stagedErr, unstagedErr, untrackedErr)
}

func (executor gitExecutor) loadWorkingDiffStats(repoPath string, staged bool, statuses map[string]string) (map[string]FileChange, error) {
	args := []string{"diff", "--no-ext-diff"}
	if staged {
		args = append(args, "--cached")
	}
	args = append(args, "--numstat", "-z", "--no-renames")
	statsOutput, statsErr := executor.runGitRaw(repoPath, args)
	stats, parseErr := parseNumstat(statsOutput, statuses)
	return stats, firstGitError(statsErr, parseErr)
}

func parseWorkingStatus(entries []string) (map[string]string, map[string]string) {
	staged := map[string]string{}
	unstaged := map[string]string{}
	for _, record := range entries {
		if len(record) < 4 || record[2] != ' ' {
			continue
		}
		path := normalizePath(record[3:])
		if path == "" {
			continue
		}
		if record[0] != ' ' && record[0] != '?' && record[0] != '!' {
			staged[path] = workingFileStatus(record[0])
		}
		if record[1] != ' ' && record[1] != '?' && record[1] != '!' {
			unstaged[path] = workingFileStatus(record[1])
		}
	}
	return staged, unstaged
}

func workingFileStatus(status byte) string {
	switch status {
	case 'A':
		return "A"
	case 'D':
		return "D"
	case 'R':
		return "R"
	default:
		return "M"
	}
}

func buildWorkingDiffChanges(stats map[string]FileChange, staged bool) []FileChange {
	changes := make([]FileChange, 0, len(stats))
	for _, stat := range stats {
		stat.ID = stat.Path + "::" + stagedLabel(staged)
		stat.Staged = staged
		changes = append(changes, stat)
	}
	return changes
}

func parseDiffBaseObjects(output string) map[string]string {
	objects := map[string]string{}
	records := strings.Split(output, "\x00")
	for index := 0; index+1 < len(records); {
		metadata := records[index]
		if metadata == "" {
			index++
			continue
		}
		parts := strings.Fields(metadata)
		if len(parts) < 5 || !strings.HasPrefix(parts[0], ":") {
			index++
			continue
		}
		filePath := normalizePath(records[index+1])
		if filePath != "" && !isZeroObjectID(parts[2]) {
			objects[filePath] = parts[2]
		}
		index += 2
	}
	return objects
}

func collectObjectIDs(groups ...map[string]string) map[string]string {
	merged := map[string]string{}
	for _, group := range groups {
		for _, objectID := range group {
			if !isZeroObjectID(objectID) {
				merged[objectID] = objectID
			}
		}
	}
	return merged
}

func isZeroObjectID(value string) bool {
	return value == "" || strings.Trim(value, "0") == ""
}

func (executor gitExecutor) readObjectSizes(repoPath string, objectIDs map[string]string) (map[string]int64, error) {
	uniqueIDs := map[string]bool{}
	for _, objectID := range objectIDs {
		if !isZeroObjectID(objectID) {
			uniqueIDs[objectID] = true
		}
	}
	if len(uniqueIDs) == 0 {
		return map[string]int64{}, nil
	}

	ids := make([]string, 0, len(uniqueIDs))
	for objectID := range uniqueIDs {
		ids = append(ids, objectID)
	}
	slices.Sort(ids)
	output, err := executor.runGitRawWithInput(
		repoPath,
		[]string{"cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"},
		strings.Join(ids, "\n")+"\n",
	)
	if err != nil {
		return nil, err
	}

	sizes := make(map[string]int64, len(ids))
	for _, line := range strings.Split(strings.TrimSpace(output), "\n") {
		parts := strings.Fields(line)
		if len(parts) == 2 && parts[1] == "missing" {
			return nil, fmt.Errorf("missing Git object %q", parts[0])
		}
		if len(parts) != 3 {
			return nil, fmt.Errorf("invalid Git object size response: %q", line)
		}
		size, parseErr := strconv.ParseInt(parts[2], 10, 64)
		if parseErr != nil {
			return nil, fmt.Errorf("invalid Git object size %q: %w", parts[2], parseErr)
		}
		sizes[parts[0]] = size
	}
	if len(sizes) != len(ids) {
		return nil, fmt.Errorf("Git object size response count mismatch: got %d, want %d", len(sizes), len(ids))
	}
	return sizes, nil
}

func resolvePreviousSizes(objectIDs map[string]string, objectSizes map[string]int64) (map[string]string, map[string]int64) {
	previousSizes := map[string]string{}
	previousSizeBytes := map[string]int64{}
	for filePath, objectID := range objectIDs {
		if size, ok := objectSizes[objectID]; ok {
			previousSizes[filePath] = formatSize(size)
			previousSizeBytes[filePath] = size
		}
	}
	return previousSizes, previousSizeBytes
}

func parseNumstat(output string, statuses map[string]string) (map[string]FileChange, error) {
	stats := map[string]FileChange{}
	for path, status := range statuses {
		stats[path] = FileChange{Path: path, Status: status}
	}
	records := strings.Split(output, "\x00")
	if !strings.Contains(output, "\x00") {
		records = strings.Split(output, "\n")
	}
	for _, record := range records {
		if record == "" {
			continue
		}
		parts := strings.SplitN(record, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		filePath := normalizePath(parts[2])
		status, ok := statuses[filePath]
		if !ok {
			return nil, fmt.Errorf("missing Git status for %q", filePath)
		}
		stats[filePath] = FileChange{
			Status: status, Path: filePath,
			Additions: toNumber(parts[0]), Deletions: toNumber(parts[1]),
		}
	}
	return stats, nil
}

func parseNameStatus(output string) map[string]string {
	statuses := map[string]string{}
	if strings.Contains(output, "\x00") {
		records := strings.Split(output, "\x00")
		for index := 0; index+1 < len(records); index += 2 {
			statuses[normalizePath(records[index+1])] = fileStatus(records[index])
		}
		return statuses
	}
	for _, record := range strings.Split(output, "\n") {
		parts := strings.SplitN(record, "\t", 2)
		if len(parts) != 2 {
			continue
		}
		statuses[normalizePath(parts[1])] = fileStatus(parts[0])
	}
	return statuses
}

func fileStatus(status string) string {
	switch strings.TrimSpace(status) {
	case "A", "D", "R":
		return strings.TrimSpace(status)
	default:
		return "M"
	}
}

func buildTrackedChanges(repoPath string, stats map[string]FileChange, previousSizes map[string]string, previousSizeBytes map[string]int64, staged bool) []FileChange {
	changes := make([]FileChange, 0, len(stats))
	for _, stat := range stats {
		stat.ID = stat.Path + "::" + stagedLabel(staged)
		sizeBytes := resolveSize(filepath.Join(repoPath, stat.Path))
		stat.Size = formatSize(sizeBytes)
		stat.SizeBytes = sizeBytes
		stat.PreviousSize = previousSizes[stat.Path]
		stat.PreviousSizeBytes = previousSizeBytes[stat.Path]
		stat.Staged = staged
		changes = append(changes, stat)
	}
	return changes
}

func (executor gitExecutor) buildUntrackedChanges(repoPath string, entries []string, existing []FileChange) ([]FileChange, error) {
	cached := executor.fileStats.repo(repoIDForPath(repoPath))
	if cached != nil {
		cached.mu.Lock()
		defer cached.mu.Unlock()
	}
	next := make(map[string]untrackedFileStats)
	now := time.Now()
	seen := map[string]bool{}
	for _, item := range existing {
		seen[item.ID] = true
	}
	changes := []FileChange{}
	var readError error
	for _, entry := range entries {
		if !strings.HasPrefix(entry, "?? ") {
			continue
		}
		filePath := normalizePath(strings.TrimPrefix(entry, "?? "))
		id := filePath + "::unstaged"
		if seen[id] {
			continue
		}
		seen[id] = true
		absolute := filepath.Join(repoPath, filepath.FromSlash(filePath))
		info, statErr := os.Stat(absolute)
		// Rule: status 之后文件被删除（如 Vite 的 .timestamp-*.mjs 临时配置）不是读取失败，也不产生变更条目。
		if errors.Is(statErr, os.ErrNotExist) {
			continue
		}
		sizeBytes := int64(0)
		if info != nil && !info.IsDir() {
			sizeBytes = info.Size()
		}
		stats := untrackedFileStats{}
		if cached != nil {
			stats = cached.files[filePath]
		}
		if !stats.matches(info, now) {
			lines, readInfo, err := executor.fileStats.readFile(absolute)
			// stat 与读取之间文件被删除时按同一规则处理。
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			stats = untrackedFileStats{lines: lines}
			if err != nil && readError == nil {
				readError = fmt.Errorf("读取未跟踪文件 %s 失败：%w", filePath, err)
			}
			if err == nil && readInfo.Mode().IsRegular() {
				stats.size, stats.modified, stats.mode, stats.cachedAt = readInfo.Size(), readInfo.ModTime(), readInfo.Mode(), now
			}
		}
		if cached != nil && stats.matches(info, now) {
			next[filePath] = stats
		}
		changes = append(changes, FileChange{
			ID: id, Status: "A", Path: filePath, Additions: stats.lines,
			Deletions: 0, Size: formatSize(sizeBytes), SizeBytes: sizeBytes, Staged: false, Untracked: true,
		})
	}
	if cached != nil {
		cached.files = next
	}
	return changes, readError
}

func extractBranch(line string) string {
	// porcelain -b 格式：## <branch>...<upstream> [ahead N, behind M]；分支名可含点号，用 "..." 分隔
	body := strings.TrimPrefix(line, "## ")
	if index := strings.Index(body, "..."); index >= 0 {
		body = body[:index]
	}
	if body == "" || body == "HEAD" {
		return "HEAD"
	}
	if index := strings.IndexAny(body, " \t"); index >= 0 {
		// 无 upstream 时的尾注，如 "HEAD (no branch)"
		body = body[:index]
	}
	if body == "" {
		return "HEAD"
	}
	return body
}

func extractRemote(line string) string {
	match := regexp.MustCompile(`\.\.\.([^ \[]+)`).FindStringSubmatch(line)
	if len(match) < 2 {
		return "—"
	}
	return strings.Split(match[1], "/")[0]
}

func extractCount(line, key string) int {
	match := regexp.MustCompile(key + ` (\d+)`).FindStringSubmatch(line)
	if len(match) < 2 {
		return 0
	}
	return toNumber(match[1])
}

func countConflicts(entries []string) int {
	count := 0
	for _, entry := range entries {
		code := ""
		if strings.HasPrefix(entry, "u ") {
			fields := strings.Fields(entry)
			if len(fields) > 1 {
				code = fields[1]
			}
		} else if len(entry) >= 2 {
			code = entry[:2]
		}
		if slices.Contains([]string{"DD", "AU", "UD", "UA", "DU", "AA", "UU"}, code) {
			count++
		}
	}
	return count
}

func compareFileChanges(left, right FileChange) int {
	if left.Staged != right.Staged {
		if left.Staged {
			return -1
		}
		return 1
	}
	return strings.Compare(left.Path, right.Path)
}

func resolveSize(filePath string) int64 {
	info, err := os.Stat(filePath)
	if err != nil || info.IsDir() {
		return 0
	}
	return info.Size()
}

func readFileLineCount(filePath string) (int, os.FileInfo, error) {
	file, err := os.Open(filePath)
	if err != nil {
		return 0, nil, err
	}
	defer file.Close()

	buffer := make([]byte, 32*1024)
	lineBreaks := 0
	hasContent := false
	for {
		readBytes, readErr := file.Read(buffer)
		if readBytes > 0 {
			hasContent = true
			lineBreaks += bytes.Count(buffer[:readBytes], []byte{'\n'})
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return 0, nil, readErr
		}
	}
	info, err := file.Stat()
	if err != nil {
		return 0, nil, err
	}
	if !hasContent {
		return 0, info, nil
	}
	return lineBreaks + 1, info, nil
}

func repoStatus(scanError string, conflicts, modified int) string {
	if scanError != "" {
		return "error"
	}
	if conflicts > 0 {
		return "conflict"
	}
	if modified > 0 {
		return "changed"
	}
	return "clean"
}
