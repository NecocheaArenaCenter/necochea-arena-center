//go:build windows

// Package tray renders the NAC agent notification-area icon.
package tray

import (
	"fmt"
	"sync"

	"github.com/getlantern/systray"
)

// Options configures the tray application.
type Options struct {
	AgentID     string
	DisplayName string
	Version     string
	Hostname    string
	Icon        []byte
	// OnReady runs after the menu exists; it should start the runner in a
	// goroutine so the systray message loop keeps the main thread.
	OnReady func(*App)
	// OnQuit runs on Salir or signal before systray.Quit.
	OnQuit func()
}

// App owns the tray menu and exposes the runner status sink.
type App struct {
	opts     Options
	mu       sync.Mutex
	status   string
	statusIt *systray.MenuItem
	quitOnce sync.Once
}

// New builds the tray application. Run must be called from the main goroutine.
func New(opts Options) *App {
	if opts.DisplayName == "" {
		opts.DisplayName = opts.AgentID
	}
	return &App{opts: opts, status: "offline"}
}

// Run blocks on the systray message loop until Quit.
func (a *App) Run() {
	systray.Run(a.onReady, nil)
}

// SetStatus updates the disabled status item.
func (a *App) SetStatus(status string) {
	a.mu.Lock()
	a.status = status
	item := a.statusIt
	a.mu.Unlock()
	if item != nil {
		item.SetTitle("Estado: " + status)
	}
}

// Quit cancels work, hides the overlay and exits the message loop once.
func (a *App) Quit() {
	a.quitOnce.Do(func() {
		if a.opts.OnQuit != nil {
			a.opts.OnQuit()
		}
		systray.Quit()
	})
}

func (a *App) onReady() {
	systray.SetIcon(a.opts.Icon)
	systray.SetTooltip("NAC Agent — " + a.opts.DisplayName)

	status := systray.AddMenuItem("Estado: "+a.currentStatus(), "")
	status.Disable()
	detail := systray.AddMenuItem(
		fmt.Sprintf("%s · %s · v%s", a.opts.DisplayName, a.opts.Hostname, a.opts.Version),
		"",
	)
	detail.Disable()
	systray.AddSeparator()
	quit := systray.AddMenuItem("Salir", "Cerrar el agente y desbloquear la PC")

	a.mu.Lock()
	a.statusIt = status
	a.mu.Unlock()
	a.SetStatus(a.currentStatus())

	if a.opts.OnReady != nil {
		a.opts.OnReady(a)
	}
	go func() {
		<-quit.ClickedCh
		a.Quit()
	}()
}

func (a *App) currentStatus() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.status == "" {
		return "offline"
	}
	return a.status
}
