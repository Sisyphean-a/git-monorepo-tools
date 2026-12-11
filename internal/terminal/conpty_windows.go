//go:build windows

package terminal

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

var updateProcThreadAttributeProc = windows.NewLazySystemDLL("kernel32.dll").NewProc("UpdateProcThreadAttribute")

type windowsPty struct {
	hpc           windows.Handle
	inRead        windows.Handle
	inWrite       windows.Handle
	outRead       windows.Handle
	outWrite      windows.Handle
	attributeList *windows.ProcThreadAttributeListContainer
	closeOnce     sync.Once
	closeErr      error
}

func newWindowsPty(cols, rows int) (*windowsPty, error) {
	inRead, inWrite, pipeErr := createPtyPipe()
	if pipeErr != nil {
		return nil, pipeErr
	}
	outRead, outWrite, pipeErr := createPtyPipe()
	if pipeErr != nil {
		_ = closeHandle(inRead)
		_ = closeHandle(inWrite)
		return nil, pipeErr
	}

	pty := &windowsPty{
		inRead:   inRead,
		inWrite:  inWrite,
		outRead:  outRead,
		outWrite: outWrite,
	}
	if err := windows.CreatePseudoConsole(windows.Coord{X: int16(cols), Y: int16(rows)}, inRead, outWrite, 0, &pty.hpc); err != nil {
		_ = pty.closeHandles()
		return nil, fmt.Errorf("创建伪控制台失败: %w", err)
	}

	attributeList, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		_ = pty.Close()
		return nil, fmt.Errorf("创建伪控制台属性列表失败: %w", err)
	}
	if err := applyPseudoConsoleAttribute(attributeList, pty.hpc); err != nil {
		attributeList.Delete()
		_ = pty.Close()
		return nil, err
	}
	pty.attributeList = attributeList
	return pty, nil
}

// spawn 让子进程挂到伪控制台上，返回进程句柄；调用方负责终止与关闭句柄。
func (p *windowsPty) spawn(executable string, argv []string, workingDir string, environ []string) (windows.Handle, error) {
	application, err := windows.UTF16PtrFromString(executable)
	if err != nil {
		return 0, err
	}
	commandLine, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(argv))
	if err != nil {
		return 0, err
	}
	environment, err := makeEnvironmentBlock(environ)
	if err != nil {
		return 0, err
	}
	var directory *uint16
	if workingDir != "" {
		if directory, err = windows.UTF16PtrFromString(workingDir); err != nil {
			return 0, err
		}
	}

	startupInfo := new(windows.StartupInfoEx)
	startupInfo.Flags = windows.STARTF_USESTDHANDLES
	startupInfo.ProcThreadAttributeList = p.attributeList.List()
	startupInfo.Cb = uint32(unsafe.Sizeof(*startupInfo))
	security := &windows.SecurityAttributes{
		Length:        uint32(unsafe.Sizeof(windows.SecurityAttributes{})),
		InheritHandle: 1,
	}
	processInfo := new(windows.ProcessInformation)

	if err := windows.CreateProcess(
		application,
		commandLine,
		security,
		security,
		false,
		windows.CREATE_UNICODE_ENVIRONMENT|windows.EXTENDED_STARTUPINFO_PRESENT,
		environment,
		directory,
		&startupInfo.StartupInfo,
		processInfo,
	); err != nil {
		return 0, err
	}
	_ = windows.CloseHandle(processInfo.Thread)
	return processInfo.Process, nil
}

func (p *windowsPty) Read(buffer []byte) (int, error) {
	var read uint32
	err := windows.ReadFile(p.outRead, buffer, &read, nil)
	return int(read), err
}

func (p *windowsPty) Write(data []byte) (int, error) {
	var written uint32
	err := windows.WriteFile(p.inWrite, data, &written, nil)
	return int(written), err
}

func (p *windowsPty) Resize(cols, rows int) error {
	if err := windows.ResizePseudoConsole(p.hpc, windows.Coord{X: int16(cols), Y: int16(rows)}); err != nil {
		return fmt.Errorf("调整伪控制台尺寸失败: %w", err)
	}
	return nil
}

func (p *windowsPty) Close() error {
	p.closeOnce.Do(func() {
		if p.attributeList != nil {
			p.attributeList.Delete()
			p.attributeList = nil
		}
		inputErr := closeHandle(p.inRead)
		outputErr := closeHandle(p.outWrite)
		windows.ClosePseudoConsole(p.hpc)
		p.closeErr = errors.Join(inputErr, outputErr, closeHandle(p.inWrite), closeHandle(p.outRead))
	})
	return p.closeErr
}

func (p *windowsPty) closeHandles() error {
	return errors.Join(closeHandle(p.inRead), closeHandle(p.inWrite), closeHandle(p.outRead), closeHandle(p.outWrite))
}

// applyPseudoConsoleAttribute 把伪控制台句柄写进 CreateProcess 属性列表。
//
// Rule: PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE 的 lpValue 是 HPCON 值本身（官方样例如此传入），
// 所以句柄按 uintptr 交给原始 API，不能做 uintptr→unsafe.Pointer 转换。
func applyPseudoConsoleAttribute(attributeList *windows.ProcThreadAttributeListContainer, pseudoConsole windows.Handle) error {
	result, _, callErr := updateProcThreadAttributeProc.Call(
		uintptr(unsafe.Pointer(attributeList.List())),
		0,
		windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
		uintptr(pseudoConsole),
		unsafe.Sizeof(pseudoConsole),
		0,
		0,
	)
	if result == 0 {
		return fmt.Errorf("写入伪控制台属性失败: %w", callErr)
	}
	return nil
}

func createPtyPipe() (read windows.Handle, write windows.Handle, err error) {
	security := &windows.SecurityAttributes{
		Length:        uint32(unsafe.Sizeof(windows.SecurityAttributes{})),
		InheritHandle: 1,
	}
	if err := windows.CreatePipe(&read, &write, security, 0); err != nil {
		return 0, 0, fmt.Errorf("创建终端管道失败: %w", err)
	}
	return read, write, nil
}

// makeEnvironmentBlock 生成 CreateProcess 需要的 UTF-16 环境块。
//
// Rule: 与替换前的实现保持一致的契约——大小写不敏感去重、保留最后一次出现的值、首字符为 '='
// 的系统项原样保留，并保证 SYSTEMROOT 存在。
func makeEnvironmentBlock(environ []string) (*uint16, error) {
	entries := dedupeWindowsEnvironment(environ)
	if !hasWindowsEnvironmentVariable(entries, "SYSTEMROOT") {
		entries = append(entries, "SYSTEMROOT="+os.Getenv("SYSTEMROOT"))
	}

	units := make([]uint16, 0, len(entries)*8)
	for _, entry := range entries {
		encoded, err := windows.UTF16FromString(entry)
		if err != nil {
			return nil, fmt.Errorf("终端环境变量无法编码: %w", err)
		}
		units = append(units, encoded...)
	}
	units = append(units, 0)
	return &units[0], nil
}

func dedupeWindowsEnvironment(environ []string) []string {
	result := make([]string, 0, len(environ))
	positions := make(map[string]int, len(environ))
	for _, entry := range environ {
		name, _, found := strings.Cut(entry, "=")
		if !found || name == "" {
			result = append(result, entry)
			continue
		}
		key := strings.ToUpper(name)
		if index, exists := positions[key]; exists {
			result[index] = entry
			continue
		}
		positions[key] = len(result)
		result = append(result, entry)
	}
	return result
}

func hasWindowsEnvironmentVariable(environ []string, name string) bool {
	for _, entry := range environ {
		key, _, found := strings.Cut(entry, "=")
		if found && strings.EqualFold(key, name) {
			return true
		}
	}
	return false
}
