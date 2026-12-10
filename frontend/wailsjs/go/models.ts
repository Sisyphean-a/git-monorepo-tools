export namespace monitor {
	
	export class FilePool {
	    count: number;
	    bytes: number;
	    netPerSecond?: number;
	
	    static createFrom(source: any = {}) {
	        return new FilePool(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.count = source["count"];
	        this.bytes = source["bytes"];
	        this.netPerSecond = source["netPerSecond"];
	    }
	}
	export class GoMemory {
	    heapBytes: number;
	    reservedBytes: number;
	    heapObjects: number;
	    goroutines: number;
	    gcCount: number;
	
	    static createFrom(source: any = {}) {
	        return new GoMemory(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.heapBytes = source["heapBytes"];
	        this.reservedBytes = source["reservedBytes"];
	        this.heapObjects = source["heapObjects"];
	        this.goroutines = source["goroutines"];
	        this.gcCount = source["gcCount"];
	    }
	}
	export class Peak {
	    privateBytes?: number;
	    heapBytes: number;
	    cpuPercent?: number;
	    nonpagedPoolBytes: number;
	
	    static createFrom(source: any = {}) {
	        return new Peak(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.privateBytes = source["privateBytes"];
	        this.heapBytes = source["heapBytes"];
	        this.cpuPercent = source["cpuPercent"];
	        this.nonpagedPoolBytes = source["nonpagedPoolBytes"];
	    }
	}
	export class Process {
	    pid: number;
	    parentPid: number;
	    name: string;
	    createdAt: number;
	    workingSetBytes?: number;
	    privateBytes?: number;
	    cpuTimeMillis?: number;
	    cpuPercent?: number;
	    handleCount?: number;
	    error?: string;
	    terminalSessionId?: string;
	    label?: string;
	    labelError?: string;
	    attributionError?: string;
	
	    static createFrom(source: any = {}) {
	        return new Process(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.pid = source["pid"];
	        this.parentPid = source["parentPid"];
	        this.name = source["name"];
	        this.createdAt = source["createdAt"];
	        this.workingSetBytes = source["workingSetBytes"];
	        this.privateBytes = source["privateBytes"];
	        this.cpuTimeMillis = source["cpuTimeMillis"];
	        this.cpuPercent = source["cpuPercent"];
	        this.handleCount = source["handleCount"];
	        this.error = source["error"];
	        this.terminalSessionId = source["terminalSessionId"];
	        this.label = source["label"];
	        this.labelError = source["labelError"];
	        this.attributionError = source["attributionError"];
	    }
	}
	export class ProcessIdentity {
	    PID: number;
	    CreatedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new ProcessIdentity(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.PID = source["PID"];
	        this.CreatedAt = source["CreatedAt"];
	    }
	}
	export class Sample {
	    capturedAt: number;
	    elapsedMillis: number;
	    intervalMillis: number;
	    privateBytes?: number;
	    heapBytes: number;
	    cpuPercent?: number;
	    pagedPoolBytes: number;
	    nonpagedPoolBytes: number;
	    filePoolCount?: number;
	    filePoolBytes?: number;
	
	    static createFrom(source: any = {}) {
	        return new Sample(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.capturedAt = source["capturedAt"];
	        this.elapsedMillis = source["elapsedMillis"];
	        this.intervalMillis = source["intervalMillis"];
	        this.privateBytes = source["privateBytes"];
	        this.heapBytes = source["heapBytes"];
	        this.cpuPercent = source["cpuPercent"];
	        this.pagedPoolBytes = source["pagedPoolBytes"];
	        this.nonpagedPoolBytes = source["nonpagedPoolBytes"];
	        this.filePoolCount = source["filePoolCount"];
	        this.filePoolBytes = source["filePoolBytes"];
	    }
	}
	export class SystemMemory {
	    totalBytes: number;
	    availableBytes: number;
	    pagedPoolBytes: number;
	    nonpagedPoolBytes: number;
	    filePool?: FilePool;
	    filePoolError?: string;
	
	    static createFrom(source: any = {}) {
	        return new SystemMemory(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.totalBytes = source["totalBytes"];
	        this.availableBytes = source["availableBytes"];
	        this.pagedPoolBytes = source["pagedPoolBytes"];
	        this.nonpagedPoolBytes = source["nonpagedPoolBytes"];
	        this.filePool = this.convertValues(source["filePool"], FilePool);
	        this.filePoolError = source["filePoolError"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TerminalScope {
	    sessionId: string;
	    repoId: string;
	    repoPath: string;
	    shell: string;
	    startedAt: number;
	    rootPid: number;
	    rootCreatedAt: number;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new TerminalScope(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sessionId = source["sessionId"];
	        this.repoId = source["repoId"];
	        this.repoPath = source["repoPath"];
	        this.shell = source["shell"];
	        this.startedAt = source["startedAt"];
	        this.rootPid = source["rootPid"];
	        this.rootCreatedAt = source["rootCreatedAt"];
	        this.error = source["error"];
	    }
	}
	export class Snapshot {
	    capturedAt: number;
	    elapsedMillis: number;
	    logicalCpus: number;
	    main: Process;
	    children: Process[];
	    terminals: TerminalScope[];
	    go: GoMemory;
	    system: SystemMemory;
	
	    static createFrom(source: any = {}) {
	        return new Snapshot(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.capturedAt = source["capturedAt"];
	        this.elapsedMillis = source["elapsedMillis"];
	        this.logicalCpus = source["logicalCpus"];
	        this.main = this.convertValues(source["main"], Process);
	        this.children = this.convertValues(source["children"], Process);
	        this.terminals = this.convertValues(source["terminals"], TerminalScope);
	        this.go = this.convertValues(source["go"], GoMemory);
	        this.system = this.convertValues(source["system"], SystemMemory);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class State {
	    revision: number;
	    live: boolean;
	    startedAt: number;
	    sampleCount: number;
	    error: string;
	    samples: Sample[];
	    peaks: Peak;
	    averageCpuPercent?: number;
	    snapshot?: Snapshot;
	
	    static createFrom(source: any = {}) {
	        return new State(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.revision = source["revision"];
	        this.live = source["live"];
	        this.startedAt = source["startedAt"];
	        this.sampleCount = source["sampleCount"];
	        this.error = source["error"];
	        this.samples = this.convertValues(source["samples"], Sample);
	        this.peaks = this.convertValues(source["peaks"], Peak);
	        this.averageCpuPercent = source["averageCpuPercent"];
	        this.snapshot = this.convertValues(source["snapshot"], Snapshot);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	

}

export namespace snapshot {
	
	export class AIProxySettings {
	    enabled: boolean;
	    host: string;
	    port: number;
	
	    static createFrom(source: any = {}) {
	        return new AIProxySettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.host = source["host"];
	        this.port = source["port"];
	    }
	}
	export class AICommitSettings {
	    apiKey: string;
	    baseUrl: string;
	    model: string;
	    maxDiffChars: number;
	    stagedOnly: boolean;
	    proxy: AIProxySettings;
	
	    static createFrom(source: any = {}) {
	        return new AICommitSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.apiKey = source["apiKey"];
	        this.baseUrl = source["baseUrl"];
	        this.model = source["model"];
	        this.maxDiffChars = source["maxDiffChars"];
	        this.stagedOnly = source["stagedOnly"];
	        this.proxy = this.convertValues(source["proxy"], AIProxySettings);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class PullResult {
	    id: string;
	    name: string;
	    path: string;
	    result: string;
	    detail: string;
	    commits?: number;
	    remoteCheck?: RemoteCheck;
	
	    static createFrom(source: any = {}) {
	        return new PullResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.path = source["path"];
	        this.result = source["result"];
	        this.detail = source["detail"];
	        this.commits = source["commits"];
	        this.remoteCheck = this.convertValues(source["remoteCheck"], RemoteCheck);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class DockerFiles {
	    compose?: string;
	    dockerfile?: string;
	
	    static createFrom(source: any = {}) {
	        return new DockerFiles(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.compose = source["compose"];
	        this.dockerfile = source["dockerfile"];
	    }
	}
	export class CommitSummary {
	    hash: string;
	    shortHash: string;
	    author: string;
	    time: string;
	    message: string;
	    additions: number;
	    deletions: number;
	    parents: number;
	    parentHashes: string[];
	    refs?: string[];
	    files: number;
	
	    static createFrom(source: any = {}) {
	        return new CommitSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hash = source["hash"];
	        this.shortHash = source["shortHash"];
	        this.author = source["author"];
	        this.time = source["time"];
	        this.message = source["message"];
	        this.additions = source["additions"];
	        this.deletions = source["deletions"];
	        this.parents = source["parents"];
	        this.parentHashes = source["parentHashes"];
	        this.refs = source["refs"];
	        this.files = source["files"];
	    }
	}
	export class FileChange {
	    id: string;
	    status: string;
	    path: string;
	    additions: number;
	    deletions: number;
	    size: string;
	    previousPath?: string;
	    sizeBytes?: number;
	    previousSize?: string;
	    previousSizeBytes?: number;
	    staged: boolean;
	    untracked?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new FileChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.status = source["status"];
	        this.path = source["path"];
	        this.additions = source["additions"];
	        this.deletions = source["deletions"];
	        this.size = source["size"];
	        this.previousPath = source["previousPath"];
	        this.sizeBytes = source["sizeBytes"];
	        this.previousSize = source["previousSize"];
	        this.previousSizeBytes = source["previousSizeBytes"];
	        this.staged = source["staged"];
	        this.untracked = source["untracked"];
	    }
	}
	export class RepoDetail {
	    id: string;
	    name: string;
	    branch: string;
	    headRevision: string;
	    refsRevision?: string;
	    path: string;
	    remote: string;
	    category: string;
	    modified: number;
	    ahead: number;
	    behind: number;
	    conflicts: number;
	    status: string;
	    scanError?: string;
	    lastScan: string;
	    remoteCheck?: RemoteCheck;
	    worktreeGroupId?: string;
	    worktreeGroupName?: string;
	    isMainWorktree?: boolean;
	    files: FileChange[];
	    stagedCount: number;
	    unstagedCount: number;
	    scannedAt: string;
	    history: CommitSummary[];
	    historyTotal: number;
	    historyHasMore: boolean;
	    dockerFiles?: DockerFiles;
	
	    static createFrom(source: any = {}) {
	        return new RepoDetail(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.branch = source["branch"];
	        this.headRevision = source["headRevision"];
	        this.refsRevision = source["refsRevision"];
	        this.path = source["path"];
	        this.remote = source["remote"];
	        this.category = source["category"];
	        this.modified = source["modified"];
	        this.ahead = source["ahead"];
	        this.behind = source["behind"];
	        this.conflicts = source["conflicts"];
	        this.status = source["status"];
	        this.scanError = source["scanError"];
	        this.lastScan = source["lastScan"];
	        this.remoteCheck = this.convertValues(source["remoteCheck"], RemoteCheck);
	        this.worktreeGroupId = source["worktreeGroupId"];
	        this.worktreeGroupName = source["worktreeGroupName"];
	        this.isMainWorktree = source["isMainWorktree"];
	        this.files = this.convertValues(source["files"], FileChange);
	        this.stagedCount = source["stagedCount"];
	        this.unstagedCount = source["unstagedCount"];
	        this.scannedAt = source["scannedAt"];
	        this.history = this.convertValues(source["history"], CommitSummary);
	        this.historyTotal = source["historyTotal"];
	        this.historyHasMore = source["historyHasMore"];
	        this.dockerFiles = this.convertValues(source["dockerFiles"], DockerFiles);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RemoteCheck {
	    status: string;
	    checkedAt: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new RemoteCheck(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.status = source["status"];
	        this.checkedAt = source["checkedAt"];
	        this.error = source["error"];
	    }
	}
	export class Repo {
	    id: string;
	    name: string;
	    branch: string;
	    headRevision: string;
	    refsRevision?: string;
	    path: string;
	    remote: string;
	    category: string;
	    modified: number;
	    ahead: number;
	    behind: number;
	    conflicts: number;
	    status: string;
	    scanError?: string;
	    lastScan: string;
	    remoteCheck?: RemoteCheck;
	    worktreeGroupId?: string;
	    worktreeGroupName?: string;
	    isMainWorktree?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Repo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.branch = source["branch"];
	        this.headRevision = source["headRevision"];
	        this.refsRevision = source["refsRevision"];
	        this.path = source["path"];
	        this.remote = source["remote"];
	        this.category = source["category"];
	        this.modified = source["modified"];
	        this.ahead = source["ahead"];
	        this.behind = source["behind"];
	        this.conflicts = source["conflicts"];
	        this.status = source["status"];
	        this.scanError = source["scanError"];
	        this.lastScan = source["lastScan"];
	        this.remoteCheck = this.convertValues(source["remoteCheck"], RemoteCheck);
	        this.worktreeGroupId = source["worktreeGroupId"];
	        this.worktreeGroupName = source["worktreeGroupName"];
	        this.isMainWorktree = source["isMainWorktree"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AppSnapshot {
	    scannedAt: string;
	    categories: string[];
	    repos: Repo[];
	    repoDetails: Record<string, RepoDetail>;
	    selectedRepoId: string;
	    pullResults: PullResult[];
	
	    static createFrom(source: any = {}) {
	        return new AppSnapshot(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.scannedAt = source["scannedAt"];
	        this.categories = source["categories"];
	        this.repos = this.convertValues(source["repos"], Repo);
	        this.repoDetails = this.convertValues(source["repoDetails"], RepoDetail, true);
	        this.selectedRepoId = source["selectedRepoId"];
	        this.pullResults = this.convertValues(source["pullResults"], PullResult);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class BackgroundTaskLog {
	    text: string;
	    cursor: number;
	    reset: boolean;
	    truncated: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BackgroundTaskLog(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.text = source["text"];
	        this.cursor = source["cursor"];
	        this.reset = source["reset"];
	        this.truncated = source["truncated"];
	    }
	}
	export class BackgroundTaskRequest {
	    taskId: string;
	    repoId: string;
	    repoName: string;
	    repoPath: string;
	    name: string;
	    command: string;
	    workDir: string;
	
	    static createFrom(source: any = {}) {
	        return new BackgroundTaskRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.taskId = source["taskId"];
	        this.repoId = source["repoId"];
	        this.repoName = source["repoName"];
	        this.repoPath = source["repoPath"];
	        this.name = source["name"];
	        this.command = source["command"];
	        this.workDir = source["workDir"];
	    }
	}
	export class BackgroundTaskState {
	    taskId: string;
	    repoId: string;
	    repoName: string;
	    repoPath: string;
	    name: string;
	    command: string;
	    workDir: string;
	    runId: number;
	    revision: number;
	    status: string;
	    startedAt: number;
	    endedAt: number;
	    exitCode?: number;
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new BackgroundTaskState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.taskId = source["taskId"];
	        this.repoId = source["repoId"];
	        this.repoName = source["repoName"];
	        this.repoPath = source["repoPath"];
	        this.name = source["name"];
	        this.command = source["command"];
	        this.workDir = source["workDir"];
	        this.runId = source["runId"];
	        this.revision = source["revision"];
	        this.status = source["status"];
	        this.startedAt = source["startedAt"];
	        this.endedAt = source["endedAt"];
	        this.exitCode = source["exitCode"];
	        this.error = source["error"];
	    }
	}
	export class RepoSnapshotUpdate {
	    repo: RepoDetail;
	    scannedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new RepoSnapshotUpdate(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repo = this.convertValues(source["repo"], RepoDetail);
	        this.scannedAt = source["scannedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class BatchResult {
	    updates?: RepoSnapshotUpdate[];
	    results?: PullResult[];
	    operation?: string;
	    scannedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new BatchResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.updates = this.convertValues(source["updates"], RepoSnapshotUpdate);
	        this.results = this.convertValues(source["results"], PullResult);
	        this.operation = source["operation"];
	        this.scannedAt = source["scannedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CommitDetail {
	    hash: string;
	    shortHash: string;
	    author: string;
	    time: string;
	    message: string;
	    additions: number;
	    deletions: number;
	    parents: number;
	    parentHashes: string[];
	    refs?: string[];
	    files: number;
	    body: string;
	    authorEmail: string;
	    committedAt: string;
	    filesChanged: string[];
	    changedFiles: FileChange[];
	
	    static createFrom(source: any = {}) {
	        return new CommitDetail(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hash = source["hash"];
	        this.shortHash = source["shortHash"];
	        this.author = source["author"];
	        this.time = source["time"];
	        this.message = source["message"];
	        this.additions = source["additions"];
	        this.deletions = source["deletions"];
	        this.parents = source["parents"];
	        this.parentHashes = source["parentHashes"];
	        this.refs = source["refs"];
	        this.files = source["files"];
	        this.body = source["body"];
	        this.authorEmail = source["authorEmail"];
	        this.committedAt = source["committedAt"];
	        this.filesChanged = source["filesChanged"];
	        this.changedFiles = this.convertValues(source["changedFiles"], FileChange);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class DockerContainer {
	    name: string;
	    state: string;
	    health?: string;
	    otherImage?: boolean;
	    localPorts?: string[];
	
	    static createFrom(source: any = {}) {
	        return new DockerContainer(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.state = source["state"];
	        this.health = source["health"];
	        this.otherImage = source["otherImage"];
	        this.localPorts = source["localPorts"];
	    }
	}
	
	export class DockerOperation {
	    id: number;
	    action: string;
	    service?: string;
	    stage: string;
	    status: string;
	    error?: string;
	    output?: string;
	    truncated?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new DockerOperation(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.action = source["action"];
	        this.service = source["service"];
	        this.stage = source["stage"];
	        this.status = source["status"];
	        this.error = source["error"];
	        this.output = source["output"];
	        this.truncated = source["truncated"];
	    }
	}
	export class DockerOutput {
	    text: string;
	    truncated: boolean;
	
	    static createFrom(source: any = {}) {
	        return new DockerOutput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.text = source["text"];
	        this.truncated = source["truncated"];
	    }
	}
	export class DockerProjectImage {
	    name: string;
	    id?: string;
	
	    static createFrom(source: any = {}) {
	        return new DockerProjectImage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.id = source["id"];
	    }
	}
	export class DockerService {
	    name: string;
	    buildable: boolean;
	    image: DockerProjectImage;
	    containers: DockerContainer[];
	
	    static createFrom(source: any = {}) {
	        return new DockerService(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.buildable = source["buildable"];
	        this.image = this.convertValues(source["image"], DockerProjectImage);
	        this.containers = this.convertValues(source["containers"], DockerContainer);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class DockerProject {
	    files: DockerFiles;
	    engine: string;
	    error?: string;
	    services: DockerService[];
	    image?: DockerProjectImage;
	
	    static createFrom(source: any = {}) {
	        return new DockerProject(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.files = this.convertValues(source["files"], DockerFiles);
	        this.engine = source["engine"];
	        this.error = source["error"];
	        this.services = this.convertValues(source["services"], DockerService);
	        this.image = this.convertValues(source["image"], DockerProjectImage);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	
	export class FileDiff {
	    repoId: string;
	    path: string;
	    staged: boolean;
	    content: string;
	
	    static createFrom(source: any = {}) {
	        return new FileDiff(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repoId = source["repoId"];
	        this.path = source["path"];
	        this.staged = source["staged"];
	        this.content = source["content"];
	    }
	}
	export class GitProxySettings {
	    enabled: boolean;
	    host: string;
	    port: number;
	
	    static createFrom(source: any = {}) {
	        return new GitProxySettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.host = source["host"];
	        this.port = source["port"];
	    }
	}
	export class ScanRoot {
	    path: string;
	    category: string;
	
	    static createFrom(source: any = {}) {
	        return new ScanRoot(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.category = source["category"];
	    }
	}
	export class Request {
	    scanRoots: ScanRoot[];
	    ignoredRepoPaths: string[];
	    concurrency: number;
	    pullStrategy: string;
	    pushStrategy: string;
	    timeoutSeconds: number;
	    refreshRemotes?: boolean;
	    proxy: GitProxySettings;
	    repoPath?: string;
	    repoCategory?: string;
	    historyScope?: string;
	    historyRefs?: string[];
	
	    static createFrom(source: any = {}) {
	        return new Request(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.scanRoots = this.convertValues(source["scanRoots"], ScanRoot);
	        this.ignoredRepoPaths = source["ignoredRepoPaths"];
	        this.concurrency = source["concurrency"];
	        this.pullStrategy = source["pullStrategy"];
	        this.pushStrategy = source["pushStrategy"];
	        this.timeoutSeconds = source["timeoutSeconds"];
	        this.refreshRemotes = source["refreshRemotes"];
	        this.proxy = this.convertValues(source["proxy"], GitProxySettings);
	        this.repoPath = source["repoPath"];
	        this.repoCategory = source["repoCategory"];
	        this.historyScope = source["historyScope"];
	        this.historyRefs = source["historyRefs"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class FileDiffRequest {
	    repoId: string;
	    snapshot: Request;
	    filePath: string;
	    previousPath?: string;
	    status: string;
	    staged: boolean;
	    untracked: boolean;
	    commitHash?: string;
	    parentHash?: string;
	
	    static createFrom(source: any = {}) {
	        return new FileDiffRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repoId = source["repoId"];
	        this.snapshot = this.convertValues(source["snapshot"], Request);
	        this.filePath = source["filePath"];
	        this.previousPath = source["previousPath"];
	        this.status = source["status"];
	        this.staged = source["staged"];
	        this.untracked = source["untracked"];
	        this.commitHash = source["commitHash"];
	        this.parentHash = source["parentHash"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	
	
	export class RepoActionRequest {
	    fileId: string;
	    filePath: string;
	    message: string;
	    repoPath: string;
	    repoCategory: string;
	
	    static createFrom(source: any = {}) {
	        return new RepoActionRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.fileId = source["fileId"];
	        this.filePath = source["filePath"];
	        this.message = source["message"];
	        this.repoPath = source["repoPath"];
	        this.repoCategory = source["repoCategory"];
	    }
	}
	export class RepoCommandRequest {
	    repoPath: string;
	    command: string;
	    streamId?: string;
	    proxy: GitProxySettings;
	
	    static createFrom(source: any = {}) {
	        return new RepoCommandRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repoPath = source["repoPath"];
	        this.command = source["command"];
	        this.streamId = source["streamId"];
	        this.proxy = this.convertValues(source["proxy"], GitProxySettings);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RepoCommandResult {
	    repoPath: string;
	    command: string;
	    output: string;
	    exitCode: number;
	    startedAt: number;
	    endedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new RepoCommandResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repoPath = source["repoPath"];
	        this.command = source["command"];
	        this.output = source["output"];
	        this.exitCode = source["exitCode"];
	        this.startedAt = source["startedAt"];
	        this.endedAt = source["endedAt"];
	    }
	}
	
	export class RepoFileContent {
	    path: string;
	    content: string;
	    size: number;
	    revision: string;
	
	    static createFrom(source: any = {}) {
	        return new RepoFileContent(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.content = source["content"];
	        this.size = source["size"];
	        this.revision = source["revision"];
	    }
	}
	export class RepoRef {
	    name: string;
	    shortName: string;
	    kind: string;
	    hash: string;
	    current?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new RepoRef(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.shortName = source["shortName"];
	        this.kind = source["kind"];
	        this.hash = source["hash"];
	        this.current = source["current"];
	    }
	}
	export class RepoHistoryPage {
	    repoId: string;
	    repoName: string;
	    path: string;
	    offset: number;
	    limit: number;
	    total: number;
	    hasMore: boolean;
	    scope?: string;
	    selectedRefs?: string[];
	    refs?: RepoRef[];
	    commits: CommitSummary[];
	
	    static createFrom(source: any = {}) {
	        return new RepoHistoryPage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repoId = source["repoId"];
	        this.repoName = source["repoName"];
	        this.path = source["path"];
	        this.offset = source["offset"];
	        this.limit = source["limit"];
	        this.total = source["total"];
	        this.hasMore = source["hasMore"];
	        this.scope = source["scope"];
	        this.selectedRefs = source["selectedRefs"];
	        this.refs = this.convertValues(source["refs"], RepoRef);
	        this.commits = this.convertValues(source["commits"], CommitSummary);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RepoLog {
	    repoId: string;
	    repoName: string;
	    path: string;
	    content: string;
	
	    static createFrom(source: any = {}) {
	        return new RepoLog(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repoId = source["repoId"];
	        this.repoName = source["repoName"];
	        this.path = source["path"];
	        this.content = source["content"];
	    }
	}
	
	
	export class RepoTreeEntry {
	    name: string;
	    path: string;
	    isDir: boolean;
	
	    static createFrom(source: any = {}) {
	        return new RepoTreeEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.isDir = source["isDir"];
	    }
	}
	
	
	export class WorkspaceBootstrap {
	    repos: Repo[];
	    selectedRepoId: string;
	    scannedAt: string;
	    categories: string[];
	
	    static createFrom(source: any = {}) {
	        return new WorkspaceBootstrap(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repos = this.convertValues(source["repos"], Repo);
	        this.selectedRepoId = source["selectedRepoId"];
	        this.scannedAt = source["scannedAt"];
	        this.categories = source["categories"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace terminal {
	
	export class DiagnosticRetention {
	    active: boolean;
	    independent: boolean;
	    closeRequested: boolean;
	    closeStarted: boolean;
	    retainedByWorkspace?: boolean;
	    publishedHasContent: boolean;
	    hasContent: boolean;
	    draftLength: number;
	    submittedCommand: boolean;
	    uncertainLine: boolean;
	    pendingInputs: number;
	    composing: boolean;
	    pendingCompositionLength: number;
	
	    static createFrom(source: any = {}) {
	        return new DiagnosticRetention(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.active = source["active"];
	        this.independent = source["independent"];
	        this.closeRequested = source["closeRequested"];
	        this.closeStarted = source["closeStarted"];
	        this.retainedByWorkspace = source["retainedByWorkspace"];
	        this.publishedHasContent = source["publishedHasContent"];
	        this.hasContent = source["hasContent"];
	        this.draftLength = source["draftLength"];
	        this.submittedCommand = source["submittedCommand"];
	        this.uncertainLine = source["uncertainLine"];
	        this.pendingInputs = source["pendingInputs"];
	        this.composing = source["composing"];
	        this.pendingCompositionLength = source["pendingCompositionLength"];
	    }
	}
	export class FrontendDiagnostic {
	    event: string;
	    repoId?: string;
	    sessionId?: string;
	    observedAt?: number;
	    sequence?: number;
	    state?: string;
	    closeSession?: boolean;
	    independent?: boolean;
	    retention?: DiagnosticRetention;
	
	    static createFrom(source: any = {}) {
	        return new FrontendDiagnostic(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.event = source["event"];
	        this.repoId = source["repoId"];
	        this.sessionId = source["sessionId"];
	        this.observedAt = source["observedAt"];
	        this.sequence = source["sequence"];
	        this.state = source["state"];
	        this.closeSession = source["closeSession"];
	        this.independent = source["independent"];
	        this.retention = this.convertValues(source["retention"], DiagnosticRetention);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TerminalSessionInfo {
	    sessionId: string;
	    repoId: string;
	    repoPath: string;
	    shell: string;
	    startedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new TerminalSessionInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sessionId = source["sessionId"];
	        this.repoId = source["repoId"];
	        this.repoPath = source["repoPath"];
	        this.shell = source["shell"];
	        this.startedAt = source["startedAt"];
	    }
	}
	export class TerminalSessionRequest {
	    repoId: string;
	    repoPath: string;
	    cols?: number;
	    rows?: number;
	
	    static createFrom(source: any = {}) {
	        return new TerminalSessionRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repoId = source["repoId"];
	        this.repoPath = source["repoPath"];
	        this.cols = source["cols"];
	        this.rows = source["rows"];
	    }
	}

}

