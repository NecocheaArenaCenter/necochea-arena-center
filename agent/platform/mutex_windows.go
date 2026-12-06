//go:build windows

package platform

import (
	"fmt"

	"golang.org/x/sys/windows"
)

// AcquireSingleInstance creates a per-agent named mutex. When a second copy
// starts, ERROR_ALREADY_EXISTS is reported and alreadyRunning is true.
func AcquireSingleInstance(agentID string) (release func(), alreadyRunning bool, err error) {
	name := "Local\\NACAgent_" + agentID
	namePtr, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return func() {}, false, fmt.Errorf("mutex name: %w", err)
	}
	handle, err := windows.CreateMutex(nil, false, namePtr)
	if err == windows.ERROR_ALREADY_EXISTS {
		if handle != 0 {
			windows.CloseHandle(handle)
		}
		return func() {}, true, nil
	}
	if err != nil {
		if handle != 0 {
			windows.CloseHandle(handle)
		}
		return func() {}, false, fmt.Errorf("CreateMutexW: %w", err)
	}
	return func() { windows.CloseHandle(handle) }, false, nil
}
