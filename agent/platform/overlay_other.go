//go:build !windows

package platform

import (
	"log/slog"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

// Overlay is a no-op overlay used outside Windows.
type Overlay struct{}

// NewOverlay returns a no-op overlay.
func NewOverlay(_ *slog.Logger) *Overlay { return &Overlay{} }

// ShowLock does nothing on non-Windows platforms.
func (o *Overlay) ShowLock() error { return nil }

// ShowWarning does nothing on non-Windows platforms.
func (o *Overlay) ShowWarning(_ string, _ int) error { return nil }

// Hide does nothing on non-Windows platforms.
func (o *Overlay) Hide() error { return nil }

// Snapshot always reports an idle overlay.
func (o *Overlay) Snapshot() protocol.OverlaySnapshot {
	return protocol.OverlaySnapshot{State: protocol.StateIdle}
}

// MarkRebooting does nothing on non-Windows platforms.
func (o *Overlay) MarkRebooting() {}
