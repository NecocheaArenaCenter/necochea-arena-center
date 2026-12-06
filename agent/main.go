// Command nac-agent is the F19 Windows pilot agent: a tray application that
// reports heartbeats, shows local overlay messages and accepts operator
// commands from the admin control service.
package main

import (
	"context"
	_ "embed"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/client"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/commands"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/config"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/platform"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/runner"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/tray"
)

// version is overridden with -X main.version at build time.
var version = "0.1.0"

//go:embed assets/icon.ico
var iconICO []byte

const (
	logMaxBytes = 5 * 1024 * 1024
)

type wallClock struct{}

func (wallClock) Now() time.Time { return time.Now() }

func main() {
	configFlag := flag.String("config", "", "ruta al config.json (por defecto junto al ejecutable)")
	flag.Parse()

	configPath := *configFlag
	if configPath == "" {
		configPath = defaultConfigPath()
	}

	cfg, err := config.Load(configPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "nac-agent: %v\n", err)
		os.Exit(1)
	}

	logger, closeLog := newLogger(cfg.LogFile)
	defer closeLog()

	hostname, err := os.Hostname()
	if err != nil || hostname == "" {
		hostname = "desconocido"
	}

	logger.Info("starting nac-agent",
		"version", version,
		"agent_id", cfg.AgentID,
		"admin_url", cfg.AdminURL,
		"hostname", hostname,
		"config", configPath,
	)

	release, alreadyRunning, err := platform.AcquireSingleInstance(cfg.AgentID)
	if err != nil {
		logger.Error("single instance check failed", "error", err)
		os.Exit(1)
	}
	if alreadyRunning {
		logger.Info("another agent instance is already running; exiting")
		return
	}
	defer release()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	overlay := platform.NewOverlay(logger)
	defer func() { _ = overlay.Hide() }()

	defer func() {
		if r := recover(); r != nil {
			logger.Error("agent panic", "error", r)
			_ = overlay.Hide()
		}
	}()

	system := platform.NewSystem()
	dispatcher := commands.New(cfg.AgentID, overlay, system, wallClock{}, logger)
	httpClient := client.New(cfg.AdminURL, cfg.Token, cfg.AgentID)

	var heartbeatRunner *runner.Runner
	app := tray.New(tray.Options{
		AgentID:     cfg.AgentID,
		DisplayName: cfg.DisplayName,
		Version:     version,
		Hostname:    hostname,
		Icon:        iconICO,
		OnReady: func(a *tray.App) {
			go func() {
				defer func() {
					if r := recover(); r != nil {
						heartbeatRunnerError(logger, r)
						a.Quit()
					}
				}()
				heartbeatRunner.Run(ctx)
			}()
		},
		OnQuit: func() {
			cancel()
			_ = overlay.Hide()
		},
	})
	heartbeatRunner = runner.New(runner.Options{
		AgentID:    cfg.AgentID,
		Version:    version,
		Hostname:   hostname,
		AdminURL:   cfg.AdminURL,
		Interval:   time.Duration(cfg.HeartbeatSeconds) * time.Second,
		Client:     httpClient,
		Overlay:    overlay,
		Dispatcher: dispatcher,
		Status:     app,
		Logger:     logger,
	})

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(signals)
	go func() {
		select {
		case <-signals:
			logger.Info("termination signal received")
			app.Quit()
		case <-ctx.Done():
		}
	}()

	app.Run()
	cancel()
	_ = overlay.Hide()
	logger.Info("nac-agent stopped")
}

func defaultConfigPath() string {
	exe, err := os.Executable()
	if err != nil {
		return "config.json"
	}
	return filepath.Join(filepath.Dir(exe), "config.json")
}

func heartbeatRunnerError(logger *slog.Logger, recovered any) {
	logger.Error("heartbeat runner panic", "error", recovered)
}

// teeWriter writes to the log file and stderr, ignoring stderr errors that are
// common in windowsgui builds.
type teeWriter struct {
	file   io.Writer
	stderr io.Writer
}

func (t teeWriter) Write(p []byte) (int, error) {
	n, err := t.file.Write(p)
	_, _ = t.stderr.Write(p) // ignored: windowsgui builds may have no stderr
	return n, err
}

func newLogger(path string) (*slog.Logger, func()) {
	rotator, err := newRotatingWriter(path, logMaxBytes)
	if err != nil {
		fmt.Fprintf(os.Stderr, "nac-agent: log file unavailable: %v\n", err)
		logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
		return logger, func() {}
	}
	writer := teeWriter{file: rotator, stderr: os.Stderr}
	logger := slog.New(slog.NewTextHandler(writer, &slog.HandlerOptions{Level: slog.LevelInfo}))
	return logger, func() { _ = rotator.Close() }
}

type rotatingWriter struct {
	mu      sync.Mutex
	path    string
	maxSize int64
	file    *os.File
	size    int64
}

func newRotatingWriter(path string, maxSize int64) (*rotatingWriter, error) {
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, err
		}
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	info, err := file.Stat()
	if err != nil {
		file.Close()
		return nil, err
	}
	return &rotatingWriter{path: path, maxSize: maxSize, file: file, size: info.Size()}, nil
}

func (w *rotatingWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return 0, os.ErrClosed
	}
	if w.size > 0 && w.size+int64(len(p)) > w.maxSize {
		w.rotate()
	}
	if w.file == nil {
		return 0, os.ErrClosed
	}
	n, err := w.file.Write(p)
	w.size += int64(n)
	return n, err
}

func (w *rotatingWriter) rotate() {
	w.file.Close()
	backup := w.path + ".1"
	_ = os.Remove(backup)
	if err := os.Rename(w.path, backup); err != nil {
		// Keep appending to the current file if rotation is not possible.
		w.file, _ = os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		return
	}
	file, err := os.OpenFile(w.path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		w.file, _ = os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		w.size = 0
		return
	}
	w.file = file
	w.size = 0
}

func (w *rotatingWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	err := w.file.Close()
	w.file = nil
	return err
}
