//go:build !windows

package platform

import "errors"

// System is a stub outside Windows.
type System struct{}

// NewSystem returns the platform system implementation.
func NewSystem() *System { return &System{} }

// Reboot is not supported outside Windows.
func (s *System) Reboot() error {
	return errors.New("reboot is only supported on Windows")
}
