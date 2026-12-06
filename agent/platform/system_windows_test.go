//go:build windows

package platform

import (
	"path/filepath"
	"reflect"
	"testing"
)

func TestShutdownCommand(t *testing.T) {
	t.Setenv("SystemRoot", `D:\Windows`)
	path, args := shutdownCommand()
	wantPath := filepath.Join(`D:\Windows`, "System32", "shutdown.exe")
	if path != wantPath {
		t.Errorf("path = %q, want %q", path, wantPath)
	}
	wantArgs := []string{"/r", "/t", "5", "/f"}
	if !reflect.DeepEqual(args, wantArgs) {
		t.Errorf("args = %v, want %v", args, wantArgs)
	}
}

func TestShutdownCommandFallback(t *testing.T) {
	t.Setenv("SystemRoot", "")
	path, args := shutdownCommand()
	wantPath := filepath.Join(`C:\Windows`, "System32", "shutdown.exe")
	if path != wantPath {
		t.Errorf("path = %q, want %q", path, wantPath)
	}
	wantArgs := []string{"/r", "/t", "5", "/f"}
	if !reflect.DeepEqual(args, wantArgs) {
		t.Errorf("args = %v, want %v", args, wantArgs)
	}
}
