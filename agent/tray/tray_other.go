//go:build !windows

// Package tray provides a no-op tray on non-Windows platforms so the agent
// core can be built and tested anywhere.
package tray

import "sync"

// Options mirrors the Windows tray options.
type Options struct {
	AgentID     string
	DisplayName string
	Version     string
	Hostname    string
	Icon        []byte
	OnReady     func(*App)
	OnQuit      func()
}

// App is a minimal non-GUI stand-in.
type App struct {
	opts     Options
	mu       sync.Mutex
	status   string
	done     chan struct{}
	quitOnce sync.Once
}

// New builds a no-op tray application.
func New(opts Options) *App {
	return &App{opts: opts, status: "offline", done: make(chan struct{})}
}

// Run calls OnReady and blocks until Quit.
func (a *App) Run() {
	if a.opts.OnReady != nil {
		a.opts.OnReady(a)
	}
	<-a.done
}

// SetStatus stores the latest status.
func (a *App) SetStatus(status string) {
	a.mu.Lock()
	a.status = status
	a.mu.Unlock()
}

// Quit runs OnQuit once and releases Run.
func (a *App) Quit() {
	a.quitOnce.Do(func() {
		if a.opts.OnQuit != nil {
			a.opts.OnQuit()
		}
		close(a.done)
	})
}
