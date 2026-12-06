//go:build windows

package platform

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

// System performs privileged Windows actions for the pilot.
type System struct{}

// NewSystem returns the Windows system implementation.
func NewSystem() *System { return &System{} }

// Reboot schedules a forced restart five seconds out and returns immediately.
// The delay lets the dispatcher acknowledge before shutdown starts. No shell is
// involved.
func (s *System) Reboot() error {
	path, args := shutdownCommand()
	cmd := exec.Command(path, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start %s: %w", path, err)
	}
	return nil
}

// shutdownCommand resolves shutdown.exe under the absolute System32 path and
// returns the fixed pilot arguments.
func shutdownCommand() (string, []string) {
	root := os.Getenv("SystemRoot")
	if root == "" {
		root = `C:\Windows`
	}
	return filepath.Join(root, "System32", "shutdown.exe"), []string{"/r", "/t", "5", "/f"}
}
