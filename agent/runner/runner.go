// Package runner owns the heartbeat loop: it builds the heartbeat, dispatches
// commands and reports connection status to the tray.
package runner

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/url"
	"os"
	"time"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/client"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/commands"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

const (
	defaultInterval          = 5 * time.Second
	defaultUnauthorizedDelay = 60 * time.Second
	dialTimeout              = 2 * time.Second
)

var defaultBackoff = []time.Duration{
	1 * time.Second,
	2 * time.Second,
	4 * time.Second,
	8 * time.Second,
	16 * time.Second,
	30 * time.Second,
}

// HeartbeatClient is the subset of client.Client used by the runner.
type HeartbeatClient interface {
	Heartbeat(ctx context.Context, req protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error)
	Ack(ctx context.Context, commandID string, ack protocol.AckRequest) error
}

// Snapshotter exposes the overlay state for the heartbeat.
type Snapshotter interface {
	Snapshot() protocol.OverlaySnapshot
}

// Dispatcher executes one command and acknowledges it.
type Dispatcher interface {
	Handle(ctx context.Context, cmd protocol.Command, ack commands.AckFunc) error
}

// StatusSink receives connection status updates for the tray.
type StatusSink interface {
	SetStatus(status string)
}

// Options configures a Runner.
type Options struct {
	AgentID    string
	Version    string
	Hostname   string
	AdminURL   string
	Interval   time.Duration
	Client     HeartbeatClient
	Overlay    Snapshotter
	Dispatcher Dispatcher
	Status     StatusSink
	Logger     *slog.Logger
}

// Runner sends heartbeats and executes commands until the context is canceled.
type Runner struct {
	opts              Options
	logger            *slog.Logger
	start             time.Time
	localIP           func() string
	wait              func(context.Context, time.Duration) error
	backoff           []time.Duration
	unauthorizedDelay time.Duration
}

// New builds a runner. Call Run to start the loop.
func New(opts Options) *Runner {
	if opts.Interval <= 0 {
		opts.Interval = defaultInterval
	}
	if opts.Hostname == "" {
		hostname, err := os.Hostname()
		if err == nil {
			opts.Hostname = hostname
		}
	}
	logger := opts.Logger
	if logger == nil {
		logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	r := &Runner{
		opts:              opts,
		logger:            logger,
		start:             time.Now(),
		wait:              waitContext,
		backoff:           defaultBackoff,
		unauthorizedDelay: defaultUnauthorizedDelay,
	}
	r.localIP = func() string { return LocalIP(opts.AdminURL) }
	return r
}

// Run executes the heartbeat loop until ctx is canceled.
func (r *Runner) Run(ctx context.Context) {
	var delay time.Duration
	backoffIndex := 0

	for {
		if ctx.Err() != nil {
			return
		}
		if delay > 0 {
			if err := r.wait(ctx, delay); err != nil {
				return
			}
		}
		if ctx.Err() != nil {
			return
		}

		req := r.buildState()
		resp, err := r.opts.Client.Heartbeat(ctx, req)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			if errors.Is(err, client.ErrUnauthorized) {
				r.setStatus("no autorizado")
				r.logger.Warn("heartbeat unauthorized; will retry", "delay", r.unauthorizedDelay.String(), "error", err)
				delay = r.unauthorizedDelay
				continue
			}
			delay = r.backoffDelay(backoffIndex)
			backoffIndex++
			r.setStatus("offline")
			r.logger.Warn("heartbeat failed; backing off", "delay", delay.String(), "error", err)
			continue
		}

		backoffIndex = 0
		r.setStatus("en línea")
		for _, command := range resp.Commands {
			if ctx.Err() != nil {
				return
			}
			cmd := command
			err := r.opts.Dispatcher.Handle(ctx, cmd, func(ctx context.Context, ack protocol.AckRequest) error {
				return r.opts.Client.Ack(ctx, cmd.CommandID, ack)
			})
			if err != nil {
				if ctx.Err() != nil {
					return
				}
				r.logger.Error("command handling failed", "command_id", cmd.CommandID, "type", cmd.Type, "error", err)
			}
		}
		delay = r.opts.Interval
	}
}

func (r *Runner) buildState() protocol.HeartbeatRequest {
	return BuildState(
		r.opts.AgentID,
		r.opts.Hostname,
		r.localIP(),
		r.opts.Overlay.Snapshot(),
		r.opts.Version,
		time.Since(r.start),
	)
}

func (r *Runner) setStatus(status string) {
	if r.opts.Status != nil {
		r.opts.Status.SetStatus(status)
	}
}

func (r *Runner) backoffDelay(index int) time.Duration {
	if len(r.backoff) == 0 {
		return 30 * time.Second
	}
	if index >= len(r.backoff) {
		return r.backoff[len(r.backoff)-1]
	}
	if index < 0 {
		return r.backoff[0]
	}
	return r.backoff[index]
}

// BuildState creates the heartbeat body from the overlay snapshot.
func BuildState(agentID, hostname, ip string, snap protocol.OverlaySnapshot, version string, uptime time.Duration) protocol.HeartbeatRequest {
	seconds := int64(uptime / time.Second)
	if seconds < 0 {
		seconds = 0
	}
	return protocol.HeartbeatRequest{
		AgentID:       agentID,
		Hostname:      hostname,
		IP:            ip,
		State:         protocol.NormalizeState(snap.State),
		AgentMode:     protocol.AgentModeTray,
		Version:       version,
		UptimeSeconds: seconds,
		Locked:        snap.Locked,
	}
}

func waitContext(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// LocalIP discovers the local address used to reach the admin service with a
// UDP dial that never sends a packet.
func LocalIP(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil || u.Hostname() == "" {
		return fallbackIP()
	}
	port := u.Port()
	if port == "" {
		switch u.Scheme {
		case "https":
			port = "443"
		default:
			port = "80"
		}
	}
	conn, err := net.DialTimeout("udp", net.JoinHostPort(u.Hostname(), port), dialTimeout)
	if err != nil {
		return fallbackIP()
	}
	defer conn.Close()
	if addr, ok := conn.LocalAddr().(*net.UDPAddr); ok && addr.IP != nil {
		return addr.IP.String()
	}
	return fallbackIP()
}

func fallbackIP() string {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return ""
	}
	for _, addr := range addrs {
		ipnet, ok := addr.(*net.IPNet)
		if !ok {
			continue
		}
		ip := ipnet.IP
		if ip.IsLoopback() || ip.To4() == nil || ip.IsLinkLocalUnicast() {
			continue
		}
		return ip.String()
	}
	return ""
}
