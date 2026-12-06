// Package platform provides the Windows overlay, privileged system actions
// and the single-instance mutex, with no-op stubs elsewhere.
package platform

import "time"

const (
	// LockText is the exact message shown while the station is locked.
	LockText = "Sesión bloqueada / esperando inicio"

	// watchdogInterval reasserts BlockInput and topmost on the overlay thread.
	watchdogInterval = 2 * time.Second

	// overlayCallTimeout bounds synchronous calls into the overlay thread.
	overlayCallTimeout = 5 * time.Second
)
